import crypto from 'crypto';
import express from 'express';
import type { Request, Response } from 'express';
import http from 'http';
import path from 'path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { WebSocket, WebSocketServer } from 'ws';
import {
  applyChessMove,
  createInitialChessState,
  serializeBoard,
  validateAndNormalizeFen,
} from './src/shared/chessRules.ts';
import type { ChessRulesState, PieceColor } from './src/shared/chessRules.ts';
import { TIME_CONTROLS } from './src/shared/multiplayerTypes.ts';
import type {
  ClientWsMessage,
  MatchOutcomeReason,
  OnlinePersonaId,
  PublicRoomState,
  RoomStatus,
  ServerWsMessage,
  TimeControlId,
  TimeControlPreset,
} from './src/shared/multiplayerTypes.ts';

import { createAuthStore, sanitizeDisplayName } from './src/server/authStore.ts';
import type { MatchResult } from './src/shared/authTypes.ts';

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const isProd = process.env.NODE_ENV === 'production';

interface PlayerSlot {
  token: string;
  avatar: OnlinePersonaId;
  connected: boolean;
  rematchRequested: boolean;
  ws: WebSocket | null;
  userId: string | null;
  displayName: string;
  levelTitle: string;
}

interface RoomRecord {
  roomId: string;
  status: RoomStatus;
  timeControl: TimeControlPreset;
  players: {
    w: PlayerSlot | null;
    b: PlayerSlot | null;
  };
  chess: ChessRulesState;
  clock: {
    whiteMs: number;
    blackMs: number;
    lastTickAt: number | null;
  };
  drawOfferFrom: PieceColor | null;
  outcome: {
    reason: MatchOutcomeReason;
    winner: PieceColor | null;
  };
  matchRecorded: boolean;
  updatedAt: number;
}

interface SocketMeta {
  roomId: string | null;
  color: PieceColor | null;
  token: string | null;
}

const rooms = new Map<string, RoomRecord>();
const socketMeta = new WeakMap<WebSocket, SocketMeta>();

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const VALID_AVATARS: OnlinePersonaId[] = ['mentor', 'roast', 'rival'];

function sanitizeAvatar(val: unknown): OnlinePersonaId {
  if (typeof val === 'string' && VALID_AVATARS.includes(val as OnlinePersonaId)) {
    return val as OnlinePersonaId;
  }
  return 'mentor';
}

function sanitizeTimeControl(val: unknown): TimeControlPreset {
  if (typeof val === 'string' && val in TIME_CONTROLS) {
    return TIME_CONTROLS[val as TimeControlId];
  }
  return TIME_CONTROLS['5+0'];
}

function generateRoomId(): string {
  for (let attempt = 0; attempt < 20; attempt++) {
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += ROOM_CODE_CHARS[crypto.randomInt(0, ROOM_CODE_CHARS.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function generateToken(): string {
  return crypto.randomBytes(16).toString('hex');
}

function sendJson(ws: WebSocket | null, payload: ServerWsMessage): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify(payload));
}

function getEffectiveClocks(room: RoomRecord, now: number): { whiteMs: number; blackMs: number } {
  let whiteMs = room.clock.whiteMs;
  let blackMs = room.clock.blackMs;
  if (room.status === 'playing' && room.clock.lastTickAt !== null) {
    const elapsed = Math.max(0, now - room.clock.lastTickAt);
    if (room.chess.currentTurn === 'w') {
      whiteMs = Math.max(0, whiteMs - elapsed);
    } else {
      blackMs = Math.max(0, blackMs - elapsed);
    }
  }
  return { whiteMs, blackMs };
}

function commitActiveClockElapsed(room: RoomRecord, now: number): boolean {
  if (room.status !== 'playing' || room.clock.lastTickAt === null) {
    return false;
  }
  const elapsed = Math.max(0, now - room.clock.lastTickAt);
  room.clock.lastTickAt = now;
  if (room.chess.currentTurn === 'w') {
    room.clock.whiteMs = Math.max(0, room.clock.whiteMs - elapsed);
    if (room.clock.whiteMs <= 0) {
      room.status = 'ended';
      room.clock.lastTickAt = null;
      room.chess.gameOver = true;
      room.outcome = { reason: 'timeout', winner: 'b' };
      return true;
    }
  } else {
    room.clock.blackMs = Math.max(0, room.clock.blackMs - elapsed);
    if (room.clock.blackMs <= 0) {
      room.status = 'ended';
      room.clock.lastTickAt = null;
      room.chess.gameOver = true;
      room.outcome = { reason: 'timeout', winner: 'w' };
      return true;
    }
  }
  return false;
}

function toPublicRoomState(room: RoomRecord): PublicRoomState {
  const now = Date.now();
  const clocks = getEffectiveClocks(room, now);
  return {
    roomId: room.roomId,
    status: room.status,
    timeControl: room.timeControl,
    players: {
      w: room.players.w
        ? {
            connected: room.players.w.connected,
            avatar: room.players.w.avatar,
            rematchRequested: room.players.w.rematchRequested,
            displayName: room.players.w.displayName,
            levelTitle: room.players.w.levelTitle,
          }
        : null,
      b: room.players.b
        ? {
            connected: room.players.b.connected,
            avatar: room.players.b.avatar,
            rematchRequested: room.players.b.rematchRequested,
            displayName: room.players.b.displayName,
            levelTitle: room.players.b.levelTitle,
          }
        : null,
    },
    chess: {
      board: serializeBoard(room.chess.board),
      currentTurn: room.chess.currentTurn,
      enPassantTarget: room.chess.enPassantTarget ? { ...room.chess.enPassantTarget } : null,
      halfMoveClock: room.chess.halfMoveClock,
      positionHistory: room.chess.positionHistory.slice(),
      moveCount: room.chess.moveCount,
      inCheck: room.chess.inCheck,
      isCheckmate: room.chess.isCheckmate,
      drawReason: room.chess.drawReason,
      gameOver: room.chess.gameOver,
      lastMove: room.chess.lastMove ? { ...room.chess.lastMove } : null,
    },
    clock: {
      whiteMs: clocks.whiteMs,
      blackMs: clocks.blackMs,
      serverTime: now,
    },
    drawOfferFrom: room.drawOfferFrom,
    outcome: { ...room.outcome },
  };
}

function broadcastRoom(room: RoomRecord, payload: ServerWsMessage): void {
  sendJson(room.players.w?.ws ?? null, payload);
  sendJson(room.players.b?.ws ?? null, payload);
}

function detachSocketFromCurrentRoom(ws: WebSocket): void {
  const meta = socketMeta.get(ws);
  if (!meta || !meta.roomId || !meta.color) return;
  const room = rooms.get(meta.roomId);
  if (room) {
    const slot = room.players[meta.color];
    if (slot && slot.token === meta.token) {
      slot.connected = false;
      slot.ws = null;
      room.updatedAt = Date.now();
      broadcastRoom(room, { type: 'room:state', state: toPublicRoomState(room) });
    }
  }
  socketMeta.set(ws, { roomId: null, color: null, token: null });
}

type AiProviderId = 'gemini' | 'anthropic' | 'groq' | 'openrouter';

const TEXT_PROVIDER_ORDER: AiProviderId[] = ['gemini', 'anthropic', 'groq', 'openrouter'];
const VISION_PROVIDER_ORDER: AiProviderId[] = ['gemini', 'anthropic', 'openrouter', 'groq'];

function normalizeAiProviderId(raw: unknown): AiProviderId | null {
  if (typeof raw !== 'string') return null;
  const val = raw.trim().toLowerCase();
  if (val === 'gemini') return 'gemini';
  if (val === 'anthropic' || val === 'haiku' || val === 'claude') return 'anthropic';
  if (val === 'groq') return 'groq';
  if (val === 'openrouter') return 'openrouter';
  return null;
}

function getAiProviderApiKey(provider: AiProviderId): string {
  if (provider === 'gemini') {
    return (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  }
  if (provider === 'anthropic') {
    return (process.env.ANTHROPIC_API_KEY || '').trim();
  }
  if (provider === 'groq') {
    return (process.env.GROQ_API_KEY || '').trim();
  }
  return (process.env.OPENROUTER_API_KEY || '').trim();
}

function getAiProviderModel(provider: AiProviderId, forVision = false): string {
  if (provider === 'gemini') {
    return forVision ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite';
  }
  if (provider === 'anthropic') {
    return (process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5-20251001').trim();
  }
  if (provider === 'groq') {
    if (forVision) {
      return (process.env.GROQ_VISION_MODEL || '').trim();
    }
    return (process.env.GROQ_MODEL || 'llama-3.3-70b-versatile').trim();
  }
  if (forVision) {
    return (
      process.env.OPENROUTER_VISION_MODEL ||
      process.env.OPENROUTER_MODEL ||
      'anthropic/claude-haiku-4.5'
    ).trim();
  }
  return (process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free').trim();
}

function getOrderedConfiguredProviders(
  preferredRaw?: unknown,
  forVision = false
): AiProviderId[] {
  const baseOrder = forVision ? VISION_PROVIDER_ORDER : TEXT_PROVIDER_ORDER;
  const preferred = normalizeAiProviderId(preferredRaw ?? process.env.AI_PROVIDER);
  const ordered = preferred
    ? [preferred, ...baseOrder.filter((p) => p !== preferred)]
    : [...baseOrder];
  return ordered.filter((p) => {
    if (!getAiProviderApiKey(p)) return false;
    if (forVision && p === 'groq' && !getAiProviderModel('groq', true)) return false;
    return true;
  });
}

function getProviderStatuses() {
  return TEXT_PROVIDER_ORDER.map((id) => ({
    id,
    configured: Boolean(getAiProviderApiKey(id)),
    model: getAiProviderModel(id, false),
    vision: id !== 'groq' || Boolean(getAiProviderModel('groq', true)),
  }));
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = getAiProviderApiKey('gemini');
  if (!apiKey) return null;
  try {
    return new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  } catch (err) {
    console.warn('Gemini server client init error:', err);
    return null;
  }
}

async function callOpenAICompatibleText(
  endpoint: string,
  apiKey: string,
  model: string,
  prompt: string,
  maxOutputTokens: number,
  timeoutMs: number,
  jsonMode: boolean,
  extraHeaders: Record<string, string> = {}
): Promise<string | null> {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      ...extraHeaders,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.4,
      max_tokens: maxOutputTokens,
      ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => `HTTP ${res.status}`);
    const err = new Error(`Provider HTTP ${res.status}: ${errText}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
  };
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content.trim() || null;
  if (Array.isArray(content)) {
    return content.map((part) => part?.text || '').join('').trim() || null;
  }
  return null;
}

async function callAnthropicText(
  apiKey: string,
  model: string,
  prompt: string,
  maxOutputTokens: number,
  timeoutMs: number
): Promise<string | null> {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: maxOutputTokens,
      temperature: 0.4,
      messages: [{ role: 'user', content: prompt }],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => `HTTP ${res.status}`);
    const err = new Error(`Anthropic HTTP ${res.status}: ${errText}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  const data = (await res.json()) as {
    content?: Array<{ type?: string; text?: string }>;
  };
  const text = (data?.content || [])
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('')
    .trim();
  return text || null;
}

function getOpenRouterHeaders(): Record<string, string> {
  const referer =
    process.env.APP_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000');
  return {
    'HTTP-Referer': referer,
    'X-Title': 'Wizard Chess 3D',
  };
}

async function callSingleTextProvider(
  provider: AiProviderId,
  prompt: string,
  maxOutputTokens: number,
  timeoutMs: number,
  jsonMode: boolean
): Promise<string | null> {
  if (provider === 'gemini') {
    const client = getGeminiClient();
    if (!client) throw new Error('Gemini client unavailable');
    const response = await client.models.generateContent({
      model: 'gemini-3.1-flash-lite',
      contents: prompt,
      config: {
        maxOutputTokens,
        ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
        thinkingConfig: {
          thinkingLevel: ThinkingLevel.MINIMAL,
        },
        abortSignal: AbortSignal.timeout(timeoutMs),
      },
    });
    return response?.text?.trim() || null;
  }

  if (provider === 'anthropic') {
    return callAnthropicText(
      getAiProviderApiKey('anthropic'),
      getAiProviderModel('anthropic', false),
      prompt,
      maxOutputTokens,
      timeoutMs
    );
  }

  if (provider === 'groq') {
    return callOpenAICompatibleText(
      'https://api.groq.com/openai/v1/chat/completions',
      getAiProviderApiKey('groq'),
      getAiProviderModel('groq', false),
      prompt,
      maxOutputTokens,
      timeoutMs,
      jsonMode
    );
  }

  return callOpenAICompatibleText(
    'https://openrouter.ai/api/v1/chat/completions',
    getAiProviderApiKey('openrouter'),
    getAiProviderModel('openrouter', false),
    prompt,
    maxOutputTokens,
    timeoutMs,
    jsonMode,
    getOpenRouterHeaders()
  );
}

async function callSingleVisionProvider(
  provider: AiProviderId,
  prompt: string,
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp',
  cleanBase64: string
): Promise<string | null> {
  if (provider === 'gemini') {
    const client = getGeminiClient();
    if (!client) throw new Error('Gemini client unavailable');
    const response = await client.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: [
        {
          inlineData: {
            mimeType,
            data: cleanBase64,
          },
        },
        { text: prompt },
      ],
      config: {
        maxOutputTokens: 450,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            fen: {
              type: Type.STRING,
              description: 'Canonical 6-field FEN string ordered rank 8 to rank 1, files a to h.',
            },
            turn: {
              type: Type.STRING,
              description: 'Side to move: w or b.',
            },
            perspective: {
              type: Type.STRING,
              description: 'Orientation in image: w (white at bottom) or b (black at bottom).',
            },
            confidence: {
              type: Type.STRING,
              description: 'Confidence level: high, medium, or low.',
            },
            notes: {
              type: Type.STRING,
              description: 'Short note in Serbian about detected orientation or uncertainty.',
            },
          },
          required: ['fen', 'turn', 'perspective', 'confidence'],
        },
        thinkingConfig: {
          thinkingLevel: ThinkingLevel.LOW,
        },
        abortSignal: AbortSignal.timeout(18000),
      },
    });
    return response?.text?.trim() || null;
  }

  const jsonPrompt = `${prompt}

Return ONLY a valid JSON object (no markdown fences) with keys: fen, turn ("w" or "b"), perspective ("w" or "b"), confidence ("high"|"medium"|"low"), notes (string in Serbian).`;

  if (provider === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': getAiProviderApiKey('anthropic'),
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: getAiProviderModel('anthropic', true),
        max_tokens: 450,
        temperature: 0.2,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: mimeType,
                  data: cleanBase64,
                },
              },
              { type: 'text', text: jsonPrompt },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(18000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => `HTTP ${res.status}`);
      throw new Error(`Anthropic vision HTTP ${res.status}: ${errText}`);
    }
    const data = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    return (
      (data?.content || [])
        .filter((b) => b?.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('')
        .trim() || null
    );
  }

  const endpoint =
    provider === 'groq'
      ? 'https://api.groq.com/openai/v1/chat/completions'
      : 'https://openrouter.ai/api/v1/chat/completions';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${getAiProviderApiKey(provider)}`,
    ...(provider === 'openrouter' ? getOpenRouterHeaders() : {}),
  };
  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: getAiProviderModel(provider, true),
      temperature: 0.2,
      max_tokens: 450,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: jsonPrompt },
            { type: 'image_url', image_url: { url: `data:${mimeType};base64,${cleanBase64}` } },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(18000),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => `HTTP ${res.status}`);
    throw new Error(`${provider} vision HTTP ${res.status}: ${errText}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return data?.choices?.[0]?.message?.content?.trim() || null;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));

  const authStore = createAuthStore();
  const authRateBuckets = new Map<string, { count: number; resetAt: number }>();

  function checkAuthRateLimit(req: Request, res: Response): boolean {
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const existing = authRateBuckets.get(key);
    if (!existing || existing.resetAt <= now) {
      authRateBuckets.set(key, { count: 1, resetAt: now + 10 * 60_000 });
      return true;
    }
    if (existing.count >= 25) {
      res.status(429).json({ error: 'Previše pokušaja prijave. Sačekaj nekoliko minuta.' });
      return false;
    }
    existing.count += 1;
    return true;
  }

  function extractBearerToken(req: Request): string | null {
    const authHeader = req.headers.authorization;
    if (typeof authHeader !== 'string') return null;
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    return match ? match[1].trim() : null;
  }

  function resolveWsPlayerIdentity(
    authToken?: unknown,
    fallbackDisplayName?: unknown
  ): { userId: string | null; displayName: string; levelTitle: string } {
    if (typeof authToken === 'string' && authToken.trim()) {
      const sess = authStore.getSessionUser(authToken.trim());
      if (sess) {
        return {
          userId: sess.user.id,
          displayName: sess.user.displayName,
          levelTitle: sess.user.stats.title,
        };
      }
    }
    return {
      userId: null,
      displayName: sanitizeDisplayName(fallbackDisplayName, 'Gost'),
      levelTitle: 'Gost',
    };
  }

  function recordCompletedOnlineRoom(room: RoomRecord): void {
    if (room.matchRecorded || room.status !== 'ended') return;
    room.matchRecorded = true;
    for (const col of ['w', 'b'] as PieceColor[]) {
      const slot = room.players[col];
      if (!slot || !slot.userId) continue;
      const oppSlot = room.players[col === 'w' ? 'b' : 'w'];
      const oppName = oppSlot?.displayName || 'Protivnik';
      const result: MatchResult =
        room.outcome.winner === null ? 'draw' : room.outcome.winner === col ? 'win' : 'loss';
      try {
        authStore.recordMatch(slot.userId, {
          mode: 'online',
          playerColor: col,
          opponentName: oppName,
          result,
          reason: room.outcome.reason || 'completed',
          moveCount: room.chess.moveCount,
        });
      } catch (err) {
        console.warn('Failed to record online match for user:', err);
      }
    }
  }

  app.post('/api/auth/register', (req: Request, res: Response) => {
    if (!checkAuthRateLimit(req, res)) return;
    const result = authStore.registerUser({
      username: req.body?.username,
      password: req.body?.password,
      displayName: req.body?.displayName,
      guestStats: req.body?.guestStats,
      guestAcademy: req.body?.guestAcademy,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result.data);
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    if (!checkAuthRateLimit(req, res)) return;
    const result = authStore.loginUser({
      username: req.body?.username,
      password: req.body?.password,
      guestStats: req.body?.guestStats,
      guestAcademy: req.body?.guestAcademy,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result.data);
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (token) {
      authStore.logoutSession(token);
    }
    res.json({ ok: true });
  });

  app.get('/api/auth/me', (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    const session = authStore.getSessionUser(token);
    if (!session) {
      res.status(401).json({ error: 'Sesija nije validna.' });
      return;
    }
    res.json(session);
  });

  app.patch('/api/profile/display-name', (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    const session = authStore.getSessionUser(token);
    if (!session) {
      res.status(401).json({ error: 'Moraš biti prijavljen.' });
      return;
    }
    const result = authStore.updateDisplayName(session.user.id, req.body?.displayName);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ user: result.user });
  });

  app.put('/api/profile/progress', (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    const session = authStore.getSessionUser(token);
    if (!session) {
      res.status(401).json({ error: 'Moraš biti prijavljen.' });
      return;
    }
    const user = authStore.syncProgress(
      session.user.id,
      req.body?.stats,
      req.body?.academyProgress
    );
    if (!user) {
      res.status(404).json({ error: 'Korisnik nije pronađen.' });
      return;
    }
    res.json({ user });
  });

  app.post('/api/profile/matches', (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    const session = authStore.getSessionUser(token);
    if (!session) {
      res.status(401).json({ error: 'Moraš biti prijavljen.' });
      return;
    }
    const rawResult = req.body?.result;
    const validResult: MatchResult =
      rawResult === 'win' || rawResult === 'loss' || rawResult === 'draw' ? rawResult : 'draw';
    const playerColor: PieceColor = req.body?.playerColor === 'b' ? 'b' : 'w';
    const opponentName = sanitizeDisplayName(req.body?.opponentName, 'AI Protivnik');
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : 'completed';
    const moveCount = Number(req.body?.moveCount) || 0;

    const updated = authStore.recordMatch(session.user.id, {
      mode: 'single',
      playerColor,
      opponentName,
      result: validResult,
      reason,
      moveCount,
    });
    res.json(updated);
  });

  app.get('/api/ai-providers', (_req: Request, res: Response) => {
    const providers = getProviderStatuses();
    const activeProviders = getOrderedConfiguredProviders(undefined, false);
    res.json({
      configured: activeProviders.length > 0,
      mode: normalizeAiProviderId(process.env.AI_PROVIDER) || 'auto',
      activeProviders,
      providers,
    });
  });

  app.get('/api/gemini/status', (_req: Request, res: Response) => {
    const activeProviders = getOrderedConfiguredProviders(undefined, false);
    res.json({
      configured: activeProviders.length > 0,
      activeProviders,
    });
  });

  const handleAiGenerate = async (req: Request, res: Response) => {
    const configuredProviders = getOrderedConfiguredProviders(req.body?.provider, false);
    if (configuredProviders.length === 0) {
      res.json({ text: null, configured: false });
      return;
    }

    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    if (!prompt) {
      res.status(400).json({ error: 'Prompt is required.' });
      return;
    }

    const rawMaxTokens = Number(req.body?.maxOutputTokens);
    const maxOutputTokens = Number.isFinite(rawMaxTokens)
      ? Math.min(700, Math.max(80, Math.round(rawMaxTokens)))
      : 120;
    const jsonMode = req.body?.jsonMode === true;
    const timeoutMs = maxOutputTokens > 200 ? 11000 : 8000;

    let lastError: unknown = null;
    let sawAbort = false;
    let sawNonAbortError = false;

    for (const provider of configuredProviders) {
      try {
        const text = await callSingleTextProvider(
          provider,
          prompt,
          maxOutputTokens,
          timeoutMs,
          jsonMode
        );
        if (text) {
          if (!res.headersSent && !res.writableEnded) {
            res.json({ text, configured: true, provider });
          }
          return;
        }
      } catch (err: unknown) {
        lastError = err;
        const errName =
          err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
        if (errName === 'AbortError' || errName === 'TimeoutError') {
          sawAbort = true;
        } else {
          sawNonAbortError = true;
        }
        console.warn(`AI provider "${provider}" failed, trying fallback:`, err);
      }
    }

    if (sawAbort && !sawNonAbortError) {
      if (!res.headersSent && !res.writableEnded) {
        res.json({ text: null, configured: true, timedOut: true });
      }
      return;
    }

    const message = lastError instanceof Error ? lastError.message : 'All AI providers failed';
    if (!res.headersSent && !res.writableEnded) {
      res.status(502).json({ text: null, configured: true, error: message });
    }
  };

  app.post('/api/gemini/generate', handleAiGenerate);
  app.post('/api/ai/generate', handleAiGenerate);

  app.post('/api/gemini/board-from-image', async (req: Request, res: Response) => {
    const rawImage = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64.trim() : '';
    if (!rawImage) {
      res.status(400).json({ ok: false, error: 'Nedostaje slika šahovske table.' });
      return;
    }

    let mimeType =
      typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim().toLowerCase() : 'image/jpeg';
    let cleanBase64 = rawImage;
    const dataUrlMatch = rawImage.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/i);
    if (dataUrlMatch) {
      mimeType = dataUrlMatch[1].toLowerCase();
      cleanBase64 = dataUrlMatch[2].trim();
    }
    if (mimeType === 'image/jpg') {
      mimeType = 'image/jpeg';
    }
    if (mimeType !== 'image/png' && mimeType !== 'image/jpeg' && mimeType !== 'image/webp') {
      res.status(400).json({ ok: false, error: 'Podržani formati slike su PNG, JPEG i WebP.' });
      return;
    }
    if (!cleanBase64 || cleanBase64.length > 7_000_000) {
      res.status(400).json({ ok: false, error: 'Slika je prazna ili prevelika za obradu.' });
      return;
    }

    const visionProviders = getOrderedConfiguredProviders(req.body?.provider, true);
    if (visionProviders.length === 0) {
      res.status(503).json({
        ok: false,
        configured: false,
        error: 'Nije podešen nijedan AI ključ sa podrškom za slike (Gemini, Anthropic ili OpenRouter).',
      });
      return;
    }

    const turnHint =
      req.body?.turnHint === 'w' || req.body?.turnHint === 'b' ? req.body.turnHint : 'auto';
    const perspectiveHint =
      req.body?.perspectiveHint === 'w' || req.body?.perspectiveHint === 'b'
        ? req.body.perspectiveHint
        : 'auto';

    const prompt = `Analyze this chessboard image and transcribe the exact chess position into a valid 6-field FEN string.

Rules:
1. Determine board orientation first:
   - ${perspectiveHint === 'w' ? 'The user specified White is at the bottom (rank 1 at bottom, rank 8 at top, files a-h left to right).' : perspectiveHint === 'b' ? 'The user specified Black is at the bottom (rank 8 at bottom, rank 1 at top, files h-a left to right).' : 'Inspect rank/file labels (1-8, a-h) or pawn directions to tell whether White is at the bottom ("w") or Black is at the bottom ("b").'}
2. ALWAYS output the FEN piece placement in canonical order: Rank 8 first down to Rank 1 last, and files a through h left to right (even if Black is at the bottom of the screenshot/photo).
3. Verify each of the 8 ranks sums to exactly 8 squares. Use uppercase (P,N,B,R,Q,K) for White pieces and lowercase (p,n,b,r,q,k) for Black pieces.
4. Distinguish Knights (N/n), Bishops (B/b), Queens (Q/q), and Kings (K/k) carefully. Confirm there is exactly 1 White King (K) and 1 Black King (k).
5. Side to move: ${turnHint === 'w' ? 'Set turn to "w".' : turnHint === 'b' ? 'Set turn to "b".' : 'Infer turn from check, move highlight, or clock if visible; otherwise default to "w".'}
6. Keep castling rights conservative (include K/Q/k/q only if king and matching rook sit on original e1/a1/h1/e8/a8/h8 squares, else "-").
7. Set "notes" in Serbian (1 short sentence) noting anything useful (e.g. orientation detected or if anything is slightly blurry).`;

    let rawText: string | null = null;
    let lastError: unknown = null;
    let sawAbort = false;
    let sawNonAbortError = false;

    for (const provider of visionProviders) {
      try {
        const candidate = await callSingleVisionProvider(
          provider,
          prompt,
          mimeType as 'image/png' | 'image/jpeg' | 'image/webp',
          cleanBase64
        );
        if (candidate) {
          rawText = candidate;
          break;
        }
      } catch (err: unknown) {
        lastError = err;
        const errName =
          err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
        if (errName === 'AbortError' || errName === 'TimeoutError') {
          sawAbort = true;
        } else {
          sawNonAbortError = true;
        }
        console.warn(`Vision AI provider "${provider}" failed, trying fallback:`, err);
      }
    }

    if (!rawText) {
      if (sawAbort && !sawNonAbortError) {
        if (!res.headersSent && !res.writableEnded) {
          res.status(504).json({
            ok: false,
            configured: true,
            error: 'Obrada slike je trajala predugo. Pokušaj ponovo sa manjom ili jasnijom slikom.',
          });
        }
        return;
      }
      if (lastError) {
        const message = lastError instanceof Error ? lastError.message : 'Obrada slike nije uspela.';
        if (!res.headersSent && !res.writableEnded) {
          res.status(502).json({ ok: false, configured: true, error: message });
        }
        return;
      }
      if (!res.headersSent && !res.writableEnded) {
        res.status(502).json({
          ok: false,
          configured: true,
          error: 'AI servis nije vratio odgovor za poslatu sliku.',
        });
      }
      return;
    }

    let parsedPayload: {
      fen?: string;
      turn?: string;
      perspective?: string;
      confidence?: string;
      notes?: string;
    };
    try {
      parsedPayload = JSON.parse(stripJsonFences(rawText));
    } catch {
      if (!res.headersSent && !res.writableEnded) {
        res.status(422).json({
          ok: false,
          configured: true,
          error: 'AI odgovor nije mogao da se protumači kao validan FEN zapis.',
        });
      }
      return;
    }

    const rawFen = typeof parsedPayload.fen === 'string' ? parsedPayload.fen.trim() : '';
    const aiTurn: PieceColor =
      turnHint !== 'auto'
        ? turnHint
        : parsedPayload.turn === 'b'
          ? 'b'
          : 'w';

    let validation = validateAndNormalizeFen(rawFen, aiTurn);
    let adjustedTurnNote = '';
    if (!validation.ok && validation.opponentInCheck && turnHint === 'auto') {
      const flippedTurn: PieceColor = aiTurn === 'w' ? 'b' : 'w';
      const flippedValidation = validateAndNormalizeFen(rawFen, flippedTurn);
      if (flippedValidation.ok) {
        validation = flippedValidation;
        adjustedTurnNote =
          flippedTurn === 'w'
            ? ' Automatski podešeno da je Beli na potezu jer je pod šahom.'
            : ' Automatski podešeno da je Crni na potezu jer je pod šahom.';
      }
    }

    if (!validation.ok || !validation.fen || !validation.state) {
      if (!res.headersSent && !res.writableEnded) {
        res.status(422).json({
          ok: false,
          configured: true,
          error:
            validation.error ||
            'Slika nije mogla pouzdano da se pretvori u šahovsku poziciju. Pokušaj sa jasnijim isečkom table.',
          rawFen,
        });
      }
      return;
    }

    const confidence =
      parsedPayload.confidence === 'high' ||
      parsedPayload.confidence === 'medium' ||
      parsedPayload.confidence === 'low'
        ? parsedPayload.confidence
        : 'medium';
    const perspective =
      parsedPayload.perspective === 'b' || parsedPayload.perspective === 'w'
        ? parsedPayload.perspective
        : perspectiveHint === 'b'
          ? 'b'
          : 'w';
    const notes = `${typeof parsedPayload.notes === 'string' ? parsedPayload.notes.trim() : ''}${adjustedTurnNote}`.trim();

    if (!res.headersSent && !res.writableEnded) {
      res.json({
        ok: true,
        configured: true,
        fen: validation.fen,
        turn: validation.state.currentTurn,
        perspective,
        confidence,
        notes,
      });
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.use((_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      if (url.pathname === '/ws') {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    socketMeta.set(ws, { roomId: null, color: null, token: null });

    ws.on('message', (raw) => {
      let msg: ClientWsMessage;
      try {
        msg = JSON.parse(String(raw)) as ClientWsMessage;
      } catch {
        sendJson(ws, { type: 'room:error', message: 'Neispravan format poruke.' });
        return;
      }

      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'room:create') {
        detachSocketFromCurrentRoom(ws);
        const roomId = generateRoomId();
        const timeControl = sanitizeTimeControl(msg.timeControlId);
        const avatar = sanitizeAvatar(msg.avatar);
        const identity = resolveWsPlayerIdentity(msg.authToken, msg.displayName);
        const side: PieceColor =
          msg.preferredSide === 'w'
            ? 'w'
            : msg.preferredSide === 'b'
              ? 'b'
              : crypto.randomInt(0, 2) === 0
                ? 'w'
                : 'b';
        const token = generateToken();
        const slot: PlayerSlot = {
          token,
          avatar,
          connected: true,
          rematchRequested: false,
          ws,
          userId: identity.userId,
          displayName: identity.displayName,
          levelTitle: identity.levelTitle,
        };
        const room: RoomRecord = {
          roomId,
          status: 'waiting',
          timeControl,
          players: {
            w: side === 'w' ? slot : null,
            b: side === 'b' ? slot : null,
          },
          chess: createInitialChessState(),
          clock: {
            whiteMs: timeControl.baseMs,
            blackMs: timeControl.baseMs,
            lastTickAt: null,
          },
          drawOfferFrom: null,
          outcome: { reason: null, winner: null },
          matchRecorded: false,
          updatedAt: Date.now(),
        };
        rooms.set(roomId, room);
        socketMeta.set(ws, { roomId, color: side, token });
        sendJson(ws, {
          type: 'room:joined',
          roomId,
          yourColor: side,
          playerToken: token,
          state: toPublicRoomState(room),
        });
        return;
      }

      if (msg.type === 'room:join') {
        const cleanCode = String(msg.roomId || '')
          .trim()
          .toUpperCase();
        const room = rooms.get(cleanCode);
        if (!room) {
          sendJson(ws, { type: 'room:error', message: 'Soba sa tim kodom ne postoji ili je istekla.' });
          return;
        }

        const avatar = sanitizeAvatar(msg.avatar);
        const identity = resolveWsPlayerIdentity(msg.authToken, msg.displayName);
        const providedToken = typeof msg.playerToken === 'string' ? msg.playerToken : '';

        // Check reconnect token first
        for (const col of ['w', 'b'] as PieceColor[]) {
          const existing = room.players[col];
          if (existing && providedToken && existing.token === providedToken) {
            detachSocketFromCurrentRoom(ws);
            if (existing.ws && existing.ws !== ws) {
              try {
                existing.ws.close();
              } catch {
                // ignore
              }
            }
            existing.ws = ws;
            existing.connected = true;
            existing.avatar = avatar;
            if (identity.userId || msg.displayName) {
              existing.userId = identity.userId;
              existing.displayName = identity.displayName;
              existing.levelTitle = identity.levelTitle;
            }
            room.updatedAt = Date.now();
            socketMeta.set(ws, { roomId: room.roomId, color: col, token: existing.token });
            const publicState = toPublicRoomState(room);
            sendJson(ws, {
              type: 'room:joined',
              roomId: room.roomId,
              yourColor: col,
              playerToken: existing.token,
              state: publicState,
            });
            broadcastRoom(room, { type: 'room:state', state: publicState });
            return;
          }
        }

        const openColor: PieceColor | null = !room.players.w ? 'w' : !room.players.b ? 'b' : null;
        if (!openColor) {
          sendJson(ws, { type: 'room:error', message: 'Ova soba je već popunjena.' });
          return;
        }

        detachSocketFromCurrentRoom(ws);
        const token = generateToken();
        room.players[openColor] = {
          token,
          avatar,
          connected: true,
          rematchRequested: false,
          ws,
          userId: identity.userId,
          displayName: identity.displayName,
          levelTitle: identity.levelTitle,
        };
        if (room.players.w && room.players.b && room.status === 'waiting') {
          room.status = 'playing';
          room.clock.lastTickAt = Date.now();
        }
        room.updatedAt = Date.now();
        socketMeta.set(ws, { roomId: room.roomId, color: openColor, token });

        const publicState = toPublicRoomState(room);
        sendJson(ws, {
          type: 'room:joined',
          roomId: room.roomId,
          yourColor: openColor,
          playerToken: token,
          state: publicState,
        });
        broadcastRoom(room, { type: 'room:state', state: publicState });
        return;
      }

      if (msg.type === 'room:reconnect') {
        const cleanCode = String(msg.roomId || '')
          .trim()
          .toUpperCase();
        const room = rooms.get(cleanCode);
        if (!room) {
          sendJson(ws, { type: 'room:error', message: 'Prethodna online partija više nije aktivna.' });
          return;
        }
        const identity = msg.authToken ? resolveWsPlayerIdentity(msg.authToken) : null;
        for (const col of ['w', 'b'] as PieceColor[]) {
          const slot = room.players[col];
          if (slot && slot.token === msg.playerToken) {
            detachSocketFromCurrentRoom(ws);
            slot.ws = ws;
            slot.connected = true;
            if (identity && identity.userId) {
              slot.userId = identity.userId;
              slot.displayName = identity.displayName;
              slot.levelTitle = identity.levelTitle;
            }
            room.updatedAt = Date.now();
            socketMeta.set(ws, { roomId: room.roomId, color: col, token: slot.token });
            const publicState = toPublicRoomState(room);
            sendJson(ws, {
              type: 'room:joined',
              roomId: room.roomId,
              yourColor: col,
              playerToken: slot.token,
              state: publicState,
            });
            broadcastRoom(room, { type: 'room:state', state: publicState });
            return;
          }
        }
        sendJson(ws, { type: 'room:error', message: 'Sesija za ovu sobu nije pronađena.' });
        return;
      }

      if (msg.type === 'room:leave') {
        detachSocketFromCurrentRoom(ws);
        return;
      }

      const meta = socketMeta.get(ws);
      if (!meta || !meta.roomId || !meta.color) {
        sendJson(ws, { type: 'room:error', message: 'Nisi povezan ni sa jednom sobom.' });
        return;
      }
      const room = rooms.get(meta.roomId);
      if (!room) {
        sendJson(ws, { type: 'room:error', message: 'Soba više ne postoji.' });
        return;
      }

      if (msg.type === 'move:submit') {
        if (room.status !== 'playing') {
          sendJson(ws, { type: 'room:error', message: 'Partija trenutno nije aktivna.' });
          return;
        }
        if (room.chess.currentTurn !== meta.color) {
          sendJson(ws, { type: 'room:error', message: 'Sačekaj potez protivnika.' });
          return;
        }

        const now = Date.now();
        const timedOut = commitActiveClockElapsed(room, now);
        if (timedOut) {
          room.updatedAt = now;
          recordCompletedOnlineRoom(room);
          const endedState = toPublicRoomState(room);
          broadcastRoom(room, { type: 'match:ended', outcome: room.outcome, state: endedState });
          return;
        }

        const result = applyChessMove(
          room.chess,
          msg.fromR,
          msg.fromC,
          msg.toR,
          msg.toC,
          msg.promotion
        );
        if (!result.ok) {
          sendJson(ws, { type: 'room:error', message: result.error });
          return;
        }

        // Apply Fischer increment to the side that just moved
        if (!result.state.gameOver && room.timeControl.incrementMs > 0) {
          if (meta.color === 'w') {
            room.clock.whiteMs += room.timeControl.incrementMs;
          } else {
            room.clock.blackMs += room.timeControl.incrementMs;
          }
        }

        room.chess = result.state;
        room.drawOfferFrom = null;
        room.updatedAt = now;

        if (room.chess.gameOver) {
          room.status = 'ended';
          room.clock.lastTickAt = null;
          if (room.chess.isCheckmate) {
            room.outcome = { reason: 'checkmate', winner: meta.color };
          } else {
            room.outcome = { reason: room.chess.drawReason || 'stalemate', winner: null };
          }
          recordCompletedOnlineRoom(room);
          const publicState = toPublicRoomState(room);
          broadcastRoom(room, { type: 'move:applied', move: result.move, state: publicState });
          broadcastRoom(room, { type: 'match:ended', outcome: room.outcome, state: publicState });
        } else {
          room.clock.lastTickAt = now;
          const publicState = toPublicRoomState(room);
          broadcastRoom(room, { type: 'move:applied', move: result.move, state: publicState });
        }
        return;
      }

      if (msg.type === 'match:resign') {
        if (room.status !== 'playing') return;
        const winner: PieceColor = meta.color === 'w' ? 'b' : 'w';
        room.status = 'ended';
        room.clock.lastTickAt = null;
        room.chess.gameOver = true;
        room.drawOfferFrom = null;
        room.outcome = { reason: 'resign', winner };
        room.updatedAt = Date.now();
        recordCompletedOnlineRoom(room);
        const publicState = toPublicRoomState(room);
        broadcastRoom(room, { type: 'match:ended', outcome: room.outcome, state: publicState });
        return;
      }

      if (msg.type === 'match:draw_offer') {
        if (room.status !== 'playing') return;
        room.drawOfferFrom = meta.color;
        room.updatedAt = Date.now();
        broadcastRoom(room, { type: 'room:state', state: toPublicRoomState(room) });
        return;
      }

      if (msg.type === 'match:draw_respond') {
        if (room.status !== 'playing' || !room.drawOfferFrom || room.drawOfferFrom === meta.color) {
          return;
        }
        if (msg.accept) {
          room.status = 'ended';
          room.clock.lastTickAt = null;
          room.chess.gameOver = true;
          room.drawOfferFrom = null;
          room.outcome = { reason: 'draw_agreed', winner: null };
          room.updatedAt = Date.now();
          recordCompletedOnlineRoom(room);
          const publicState = toPublicRoomState(room);
          broadcastRoom(room, { type: 'match:ended', outcome: room.outcome, state: publicState });
        } else {
          room.drawOfferFrom = null;
          room.updatedAt = Date.now();
          broadcastRoom(room, { type: 'room:state', state: toPublicRoomState(room) });
        }
        return;
      }

      if (msg.type === 'match:rematch') {
        if (room.status !== 'ended') return;
        const slot = room.players[meta.color];
        if (!slot) return;
        slot.rematchRequested = true;
        room.updatedAt = Date.now();

        if (room.players.w?.rematchRequested && room.players.b?.rematchRequested) {
          const prevWhite = room.players.w;
          const prevBlack = room.players.b;
          prevWhite.rematchRequested = false;
          prevBlack.rematchRequested = false;

          // Swap colors for rematch
          room.players.w = prevBlack;
          room.players.b = prevWhite;
          room.chess = createInitialChessState();
          room.status = 'playing';
          room.clock = {
            whiteMs: room.timeControl.baseMs,
            blackMs: room.timeControl.baseMs,
            lastTickAt: Date.now(),
          };
          room.drawOfferFrom = null;
          room.outcome = { reason: null, winner: null };
          room.matchRecorded = false;

          if (room.players.w.ws) {
            socketMeta.set(room.players.w.ws, {
              roomId: room.roomId,
              color: 'w',
              token: room.players.w.token,
            });
          }
          if (room.players.b.ws) {
            socketMeta.set(room.players.b.ws, {
              roomId: room.roomId,
              color: 'b',
              token: room.players.b.token,
            });
          }

          const publicState = toPublicRoomState(room);
          sendJson(room.players.w.ws, {
            type: 'room:rematch_started',
            roomId: room.roomId,
            yourColor: 'w',
            state: publicState,
          });
          sendJson(room.players.b.ws, {
            type: 'room:rematch_started',
            roomId: room.roomId,
            yourColor: 'b',
            state: publicState,
          });
        } else {
          broadcastRoom(room, { type: 'room:state', state: toPublicRoomState(room) });
        }
      }
    });

    ws.on('close', () => {
      detachSocketFromCurrentRoom(ws);
    });
  });

  // Authoritative clock timeout & periodic sync + room garbage collection
  let tickCounter = 0;
  setInterval(() => {
    const now = Date.now();
    tickCounter += 1;

    for (const [roomId, room] of rooms.entries()) {
      if (room.status === 'playing') {
        const timedOut = commitActiveClockElapsed(room, now);
        if (timedOut) {
          room.updatedAt = now;
          recordCompletedOnlineRoom(room);
          const endedState = toPublicRoomState(room);
          broadcastRoom(room, { type: 'match:ended', outcome: room.outcome, state: endedState });
          continue;
        }
        if (tickCounter % 8 === 0) {
          broadcastRoom(room, {
            type: 'clock:sync',
            whiteMs: room.clock.whiteMs,
            blackMs: room.clock.blackMs,
            currentTurn: room.chess.currentTurn,
            serverTime: now,
          });
        }
      }

      const bothDisconnected = !room.players.w?.connected && !room.players.b?.connected;
      if (bothDisconnected && now - room.updatedAt > 15 * 60_000) {
        rooms.delete(roomId);
      } else if (now - room.updatedAt > 60 * 60_000) {
        rooms.delete(roomId);
      }
    }
  }, 250);

  httpServer.listen(PORT, HOST, () => {
    console.log(`Wizard Chess server listening on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
