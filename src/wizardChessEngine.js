import * as THREE_NS from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { createSceneEnvironments } from './services/sceneEnvironments';
import { SCENE_THEMES } from './services/sceneThemes';
import { createOpponentHologramSystem } from './services/opponentHolograms';
import { boardToFen, DEFAULT_START_FEN, parseFenPosition, squareToCoords, validateAndNormalizeFen } from './shared/chessRules';
import { stockfishService } from './services/stockfishService';
import { createOutdoorParkEnvironment } from './three/environments/outdoorParkEnv';

/** @type {any} */
const THREE = THREE_NS;
const SkeletonUtils = { clone: cloneSkeleton };

export function initWizardChess() {
    // =========================================================================
    // Constants & Board Coordinates
    // =========================================================================
    const PIECE_TYPES = ['pawn', 'rook', 'knight', 'bishop', 'queen', 'king'];
    const PIECE_VALUES = { pawn: 100, knight: 320, bishop: 330, rook: 500, queen: 900, king: 20000 };
    const PIECE_SET_IDS = ['wizard', 'ancient', 'dragon', 'medieval', 'vitez', 'srpski', 'klasicni'];
    const BOARD_SQ_SIZE = 0.34;
    const BOARD_FIT_PIECE_HEIGHTS = {
      pawn: BOARD_SQ_SIZE * 1.1,
      rook: BOARD_SQ_SIZE * 1.45 * 0.75,
      knight: BOARD_SQ_SIZE * 1.65 * 0.75,
      bishop: BOARD_SQ_SIZE * 1.75 * 0.75,
      queen: BOARD_SQ_SIZE * 1.95 * 0.75,
      king: BOARD_SQ_SIZE * 2.15 * 0.75
    };
    const BOARD_SURFACE_Y = 0.775;

    function boardToWorld(r, c) {
      return new THREE.Vector3(
        (c - 3.5) * BOARD_SQ_SIZE,
        BOARD_SURFACE_Y,
        (r - 3.5) * BOARD_SQ_SIZE
      );
    }

    function easeInOutCubic(x) {
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    }

    function easeOutCubic(x) {
      return 1 - Math.pow(1 - x, 3);
    }

    // =========================================================================
    // Scene, Camera, Renderer, and Cathedral Lighting
    // =========================================================================
    const container = document.getElementById('canvas-container') || document.getElementById('viewport-container');
    if (container) container.innerHTML = '';
    const isAutomatedTest = Boolean(
      navigator.webdriver || new URLSearchParams(window.location.search).get('autotest') === '1'
    );
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: isAutomatedTest
    });
    renderer.setSize(window.innerWidth, window.innerHeight);
    const maxPixelRatio = window.innerWidth <= 768 ? 1.5 : 2;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPixelRatio));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.24;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070a12);
    scene.fog = new THREE.FogExp2(0x080b14, 0.015);
    const sceneThemeGroups = createSceneEnvironments();
    for (const group of Object.values(sceneThemeGroups)) {
      scene.add(group);
    }
    const opponentHologram = createOpponentHologramSystem();
    scene.add(opponentHologram.group);
    let cathedralRoot = null;
    let ambienceMode = 'cathedral';
    let outdoorParkEnv = null;

    // Self-contained Cathedral PMREM Environment (inspired by three-gpu-pathtracer & realism-effects)
    function createCathedralPMREMEnvironment(glRenderer) {
      const pmremGen = new THREE.PMREMGenerator(glRenderer);
      pmremGen.compileEquirectangularShader();
      const envScene = new THREE.Scene();
      envScene.background = new THREE.Color(0x161412);
      const boxGeo = new THREE.BoxGeometry(1, 1, 1);
      const tempMats = [];
      const addPanel = (colorHex, intensity, pos, scl) => {
        const mat = new THREE.MeshBasicMaterial({
          color: new THREE.Color(colorHex).multiplyScalar(intensity)
        });
        tempMats.push(mat);
        const m = new THREE.Mesh(boxGeo, mat);
        m.position.fromArray(pos);
        m.scale.fromArray(scl);
        envScene.add(m);
      };
      // Upper Gothic clerestory & Rose Window light panels
      addPanel(0xdce6f7, 2.4, [0, 9.5, -12.0], [10.0, 2.0, 1.5]);
      addPanel(0xffe0b5, 2.2, [0, 9.5, 12.0], [10.0, 2.0, 1.5]);
      addPanel(0xd4deee, 1.8, [-9.0, 6.5, 0.0], [1.2, 4.5, 16.0]);
      addPanel(0xd4deee, 1.8, [9.0, 6.5, 0.0], [1.2, 4.5, 16.0]);
      // Warm twin fire cauldron & limestone floor bounce panels
      addPanel(0xff9438, 3.2, [-4.5, 1.6, 0.0], [2.2, 2.2, 4.0]);
      addPanel(0xff9438, 3.2, [4.5, 1.6, 0.0], [2.2, 2.2, 4.0]);
      addPanel(0x6e5c49, 0.9, [0, -4.0, 0.0], [16.0, 1.0, 24.0]);
      const envTex = pmremGen.fromScene(envScene, 0.04).texture;
      boxGeo.dispose();
      for (const m of tempMats) m.dispose();
      pmremGen.dispose();
      return envTex;
    }

    function createParkPMREMEnvironment(glRenderer) {
      const pmremGen = new THREE.PMREMGenerator(glRenderer);
      pmremGen.compileEquirectangularShader();
      const envScene = new THREE.Scene();
      envScene.background = new THREE.Color(0xc5e1f7);
      const boxGeo = new THREE.BoxGeometry(1, 1, 1);
      const tempMats = [];
      const addPanel = (colorHex, intensity, pos, scl) => {
        const mat = new THREE.MeshBasicMaterial({
          color: new THREE.Color(colorHex).multiplyScalar(intensity)
        });
        tempMats.push(mat);
        const m = new THREE.Mesh(boxGeo, mat);
        m.position.fromArray(pos);
        m.scale.fromArray(scl);
        envScene.add(m);
      };
      // Bright Central Park afternoon sky dome, warm sun patch, surrounding trees & stone ground bounce
      addPanel(0x9ecbf0, 1.9, [0, 12.0, 0], [28.0, 1.0, 28.0]);
      addPanel(0xfff3d6, 2.8, [10.0, 9.0, 7.0], [6.0, 4.0, 6.0]);
      addPanel(0xdceeff, 1.4, [0, 3.0, -14.0], [24.0, 6.0, 1.2]);
      addPanel(0xdceeff, 1.4, [0, 3.0, 14.0], [24.0, 6.0, 1.2]);
      addPanel(0x6b855e, 1.0, [0, -5.0, 0], [26.0, 1.0, 26.0]);
      const envTex = pmremGen.fromScene(envScene, 0.04).texture;
      boxGeo.dispose();
      for (const m of tempMats) m.dispose();
      pmremGen.dispose();
      return envTex;
    }

    const cathedralEnvMap = createCathedralPMREMEnvironment(renderer);
    let parkEnvMap = null;
    scene.environment = cathedralEnvMap;
    if ('environmentIntensity' in scene) {
      scene.environmentIntensity = 0.24;
    }

    const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.22, 65);
    camera.position.set(0, 2.22, 2.72);

    const orbitControls = new OrbitControls(camera, renderer.domElement);
    orbitControls.enableDamping = true;
    orbitControls.dampingFactor = 0.16;
    orbitControls.maxPolarAngle = Math.PI * 0.88;
    orbitControls.minPolarAngle = 0.05;
    orbitControls.minDistance = 0.95;
    orbitControls.maxDistance = 36.0;
    orbitControls.target.set(0, 0.85, -0.15);
    orbitControls.update();

    // =========================================================================
    // Feature 5: Hold Shift + Mouse Drag (Left=Rotate, Right=Pan) Axis Lock (X or Y)
    // =========================================================================
    let isShiftKeyDown = false;
    const shiftDragState = {
      active: false,
      startX: 0,
      startY: 0,
      lockedAxis: null // 'x' | 'y' | null
    };

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Shift') isShiftKeyDown = true;
    });
    window.addEventListener('keyup', (e) => {
      if (e.key === 'Shift') {
        isShiftKeyDown = false;
        shiftDragState.lockedAxis = null;
      }
    });

    // Capture pointerdown BEFORE OrbitControls so Shift+LeftClick stays ROTATE (instead of OrbitControls' default Shift->PAN swap)
    renderer.domElement.addEventListener(
      'pointerdown',
      (e) => {
        shiftDragState.active = true;
        shiftDragState.startX = e.clientX;
        shiftDragState.startY = e.clientY;
        shiftDragState.lockedAxis = null;
        if (e.shiftKey) {
          isShiftKeyDown = true;
          if (e.button === 0) {
            try {
              Object.defineProperty(e, 'shiftKey', {
                get: () => false,
                configurable: true
              });
            } catch (err) {}
          }
        }
      },
      { capture: true }
    );

    window.addEventListener('pointerup', () => {
      shiftDragState.active = false;
      shiftDragState.lockedAxis = null;
    });

    const origHandleMouseMoveRotate = orbitControls._handleMouseMoveRotate.bind(orbitControls);
    orbitControls._handleMouseMoveRotate = function (event) {
      if (event.shiftKey || isShiftKeyDown) {
        const dx = Math.abs(event.clientX - shiftDragState.startX);
        const dy = Math.abs(event.clientY - shiftDragState.startY);
        if (!shiftDragState.lockedAxis && (dx > 2 || dy > 2)) {
          shiftDragState.lockedAxis = dx >= dy ? 'x' : 'y';
        }
        if (shiftDragState.lockedAxis === 'x') {
          return origHandleMouseMoveRotate({
            clientX: event.clientX,
            clientY: this._rotateStart.y
          });
        } else if (shiftDragState.lockedAxis === 'y') {
          return origHandleMouseMoveRotate({
            clientX: this._rotateStart.x,
            clientY: event.clientY
          });
        }
      } else {
        shiftDragState.lockedAxis = null;
      }
      return origHandleMouseMoveRotate(event);
    };

    const origHandleMouseMovePan = orbitControls._handleMouseMovePan.bind(orbitControls);
    orbitControls._handleMouseMovePan = function (event) {
      if (event.shiftKey || isShiftKeyDown) {
        const dx = Math.abs(event.clientX - shiftDragState.startX);
        const dy = Math.abs(event.clientY - shiftDragState.startY);
        if (!shiftDragState.lockedAxis && (dx > 2 || dy > 2)) {
          shiftDragState.lockedAxis = dx >= dy ? 'x' : 'y';
        }
        if (shiftDragState.lockedAxis === 'x') {
          return origHandleMouseMovePan({
            clientX: event.clientX,
            clientY: this._panStart.y
          });
        } else if (shiftDragState.lockedAxis === 'y') {
          return origHandleMouseMovePan({
            clientX: this._panStart.x,
            clientY: event.clientY
          });
        }
      } else {
        shiftDragState.lockedAxis = null;
      }
      return origHandleMouseMovePan(event);
    };

    // Dramatic Chiaroscuro Cathedral & Board Lighting (restoring original-example 3D stone relief & warm firelight contrast)
    const hemiLight = new THREE.HemisphereLight(0xd8ccb8, 0x261d14, 0.62);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff0d6, 2.55);
    keyLight.position.set(3.8, 8.5, 4.2);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 2048;
    keyLight.shadow.mapSize.height = 2048;
    keyLight.shadow.camera.near = 1.0;
    keyLight.shadow.camera.far = 22.0;
    const d = 3.2;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    // Subtle directional rim/fill (kept low so opposing directional lights never cancel normal-map mortar shadows)
    const rimLight = new THREE.DirectionalLight(0xd8cbb8, 0.72);
    rimLight.position.set(-4.5, 6.0, -6.5);
    scene.add(rimLight);

    const southFillLight = new THREE.DirectionalLight(0xffe4c0, 0.52);
    southFillLight.position.set(4.2, 5.8, 7.5);
    scene.add(southFillLight);

    // Twin Flickering Brazier Point Lights (centered at x = +/-3.65, z = 0.00; flanking column bounce is evaluated in shader)
    const brazierCoords = [
      { pos: [-3.65, 1.08, 0.00], baseIntensity: 4.35, dist: 18.0 },
      { pos: [3.65, 1.08, 0.00], baseIntensity: 4.35, dist: 18.0 }
    ];
    const brazierLights = [];
    const sceneThemeMaterials = [];
    for (const cfg of brazierCoords) {
      const pLight = new THREE.PointLight(0xff8e32, cfg.baseIntensity, cfg.dist, 1.40);
      pLight.position.set(cfg.pos[0], cfg.pos[1], cfg.pos[2]);
      pLight.userData.baseIntensity = cfg.baseIntensity;
      scene.add(pLight);
      brazierLights.push(pLight);
    }

    let activeSceneTheme = null;
    function setSceneTheme(themeId) {
      const theme = SCENE_THEMES[themeId];
      if (!theme) {
        console.warn(`Unknown scene theme: ${themeId}`);
        if (themeId !== 'mentor') setSceneTheme('mentor');
        return false;
      }
      activeSceneTheme = themeId;
      opponentHologram.setPersona(themeId);

      // In Central Park Zen mode, remember persona choice without resurrecting cathedral props/lighting
      if (ambienceMode === 'park') {
        return true;
      }

      for (const [id, group] of Object.entries(sceneThemeGroups)) {
        group.visible = id === themeId;
      }
      if (cathedralRoot) cathedralRoot.visible = true;

      scene.background.setHex(theme.background);
      scene.fog.color.setHex(theme.fog);
      scene.fog.density = theme.fogDensity;
      hemiLight.color.setHex(theme.hemisphereSky);
      hemiLight.groundColor.setHex(theme.hemisphereGround);
      hemiLight.intensity = theme.hemisphereIntensity;
      keyLight.color.setHex(theme.keyLight);
      keyLight.intensity = theme.keyIntensity;
      rimLight.color.setHex(theme.rimLight);
      rimLight.intensity = theme.rimIntensity;
      southFillLight.color.setHex(theme.fillLight);
      southFillLight.intensity = theme.fillIntensity;

      for (const light of brazierLights) {
        light.color.setHex(theme.brazierLight);
        light.userData.baseIntensity = theme.brazierIntensity;
      }

      const tint = new THREE.Color(theme.stoneTint);
      for (const material of sceneThemeMaterials) {
        if (!material.userData.sceneThemeBaseColor) {
          material.userData.sceneThemeBaseColor = material.color.clone();
        }
        material.color.copy(material.userData.sceneThemeBaseColor).multiply(tint);
        material.needsUpdate = true;
      }

      renderer.shadowMap.needsUpdate = true;
      return true;
    }

    setSceneTheme('mentor');

    // Realistic Gaseous GLSL Brazier Flames & Soft Warm Firelight Glow (zero bouncing shapes)
    const brazierFireUniforms = [];
    const brazierGlowSprites = [];

    function createSoftGlowTexture() {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 256;
      const ctx = canvas.getContext('2d');
      const grad = ctx.createRadialGradient(128, 128, 2, 128, 128, 128);
      grad.addColorStop(0.0, 'rgba(255, 226, 155, 0.88)');
      grad.addColorStop(0.18, 'rgba(255, 154, 52, 0.50)');
      grad.addColorStop(0.45, 'rgba(255, 92, 16, 0.18)');
      grad.addColorStop(0.75, 'rgba(210, 48, 4, 0.04)');
      grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 256, 256);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    }

    // Strip the 14 tiny static icosphere spark balls baked above Opt8_Brazier_Flame_Mid (y > 1.26, height < 0.10)
    // while preserving 100% of the sculpted flame tongues (which start at y = 0.59..0.61)
    function stripIcosphereSparksFromFlameGeometry(geometry) {
      if (!geometry || !geometry.attributes || !geometry.attributes.position) return;
      const pos = geometry.attributes.position;
      if (geometry.index) {
        const idx = geometry.index.array;
        for (let i = 0; i < idx.length; i += 3) {
          const i0 = idx[i];
          const i1 = idx[i + 1];
          const i2 = idx[i + 2];
          const y0 = pos.getY(i0);
          const y1 = pos.getY(i1);
          const y2 = pos.getY(i2);
          const minY = Math.min(y0, y1, y2);
          if (minY > 1.25) {
            idx[i] = 0;
            idx[i + 1] = 0;
            idx[i + 2] = 0;
          }
        }
        geometry.index.needsUpdate = true;
      } else {
        for (let i = 0; i < pos.count; i += 3) {
          const y0 = pos.getY(i);
          const y1 = pos.getY(i + 1);
          const y2 = pos.getY(i + 2);
          if (Math.min(y0, y1, y2) > 1.25) {
            pos.setXYZ(i, 0, 0, 0);
            pos.setXYZ(i + 1, 0, 0, 0);
            pos.setXYZ(i + 2, 0, 0, 0);
          }
        }
        pos.needsUpdate = true;
      }
    }

    // =========================================================================
    // Cathedral Room Boundary Clamping (Floor, Ceiling, Side & End Walls)
    // & Solid Cylindrical Column Collision / Circumferential Sliding Solver
    // =========================================================================
    const CATHEDRAL_BOUNDS = {
      minX: -6.65,
      maxX: 6.65,
      minY: 0.34,
      maxY: 8.85,
      minZ: -18.10,
      maxZ: 18.10
    };

    // 12 freestanding columns spread wider across the nave; the 4 columns closest to the chessboard (z = +/-2.20)
    // have been removed to create a grand 13.70m open Atrium around the altar and centered fire braziers
    const CATHEDRAL_COLUMN_ROWS = [
      { z: -16.65, xAbs: 4.25 },
      { z: -11.85, xAbs: 4.25 },
      { z: -6.85,  xAbs: 4.65 },
      { z: 6.85,   xAbs: 4.65 },
      { z: 11.85,  xAbs: 4.25 },
      { z: 16.65,  xAbs: 4.25 }
    ];
    const CATHEDRAL_SOLID_PILLARS = [
      ...CATHEDRAL_COLUMN_ROWS.flatMap(({ z, xAbs }) => [
        { x: -xAbs, z, r: 0.86, maxY: 9.65, isColumn: true },
        { x: xAbs,  z, r: 0.86, maxY: 9.65, isColumn: true }
      ]),
      { x: -3.65, z: 0.00, r: 0.68, maxY: 1.95, isColumn: false },
      { x: 3.65,  z: 0.00, r: 0.68, maxY: 1.95, isColumn: false }
    ];

    function clampPointToCathedralRoom(pt, isTarget = false) {
      if (ambienceMode === 'park') {
        pt.x = Math.max(-22.0, Math.min(22.0, pt.x));
        pt.z = Math.max(-22.0, Math.min(22.0, pt.z));
        const localMinY = isTarget ? 0.20 : 0.35;
        pt.y = Math.max(localMinY, Math.min(16.0, pt.y));
        return;
      }
      const margin = isTarget ? 0.15 : 0.0;
      pt.x = Math.max(CATHEDRAL_BOUNDS.minX - margin, Math.min(CATHEDRAL_BOUNDS.maxX + margin, pt.x));
      pt.z = Math.max(CATHEDRAL_BOUNDS.minZ - margin, Math.min(CATHEDRAL_BOUNDS.maxZ + margin, pt.z));
      // Account for the sloped side-aisle ceiling vault outside x = +/-4.15
      const aisleDrop = Math.max(0, Math.abs(pt.x) - 4.15) * 0.55;
      const localMaxY = Math.min(CATHEDRAL_BOUNDS.maxY, 9.05 - aisleDrop);
      const localMinY = isTarget ? 0.20 : CATHEDRAL_BOUNDS.minY;
      pt.y = Math.max(localMinY, Math.min(localMaxY, pt.y));
    }

    function enforceCathedralBoundsAndSolidColumns(prevPos, curPos, targetPos) {
      clampPointToCathedralRoom(targetPos, true);
      clampPointToCathedralRoom(curPos, false);

      if (isAnimatingMove) {
        if (Math.abs(curPos.x) < 2.48 && Math.abs(curPos.z) < 2.38) {
          curPos.y = Math.max(curPos.y, BOARD_SURFACE_Y + 0.30);
        }
        return;
      }

      const x0 = prevPos ? prevPos.x : curPos.x;
      const z0 = prevPos ? prevPos.z : curPos.z;
      let x1 = curPos.x;
      let z1 = curPos.z;
      const moveDx = x1 - x0;
      const moveDz = z1 - z0;
      const moveLenSq = moveDx * moveDx + moveDz * moveDz;
      const moveLen = Math.sqrt(moveLenSq);
      const isContinuousStep = Boolean(prevPos) && moveLen > 1e-5 && moveLen < 8.0;

      if (ambienceMode !== 'park') {
        for (const p of CATHEDRAL_SOLID_PILLARS) {
          if (curPos.y > p.maxY) continue;

          let tClosest = 1.0;
          if (isContinuousStep) {
            tClosest = ((p.x - x0) * moveDx + (p.z - z0) * moveDz) / moveLenSq;
            tClosest = Math.max(0.0, Math.min(1.0, tClosest));
          }
          const cxSeg = x0 + moveDx * tClosest;
          const czSeg = z0 + moveDz * tClosest;
          const dSeg = isContinuousStep ? Math.hypot(cxSeg - p.x, czSeg - p.z) : Infinity;
          const dEnd = Math.hypot(x1 - p.x, z1 - p.z);

          if (dSeg < p.r || dEnd < p.r) {
            if (typeof window.__wizardChessTelemetry === 'object' && window.__wizardChessTelemetry && p.isColumn) {
              window.__wizardChessTelemetry.columnDeflections = (window.__wizardChessTelemetry.columnDeflections || 0) + 1;
            }

            if (isContinuousStep) {
              // Smooth tangential circumferential slide around the column
              const startAng = Math.atan2(z0 - p.z, x0 - p.x);
              const endAng = Math.atan2(z1 - p.z, x1 - p.x);
              let deltaAng = endAng - startAng;
              while (deltaAng > Math.PI) deltaAng -= Math.PI * 2;
              while (deltaAng < -Math.PI) deltaAng += Math.PI * 2;

              // Project step onto unit tangent at startAng; if pushing dead-on into column center, bias toward center aisle
              const tanX = -Math.sin(startAng);
              const tanZ = Math.cos(startAng);
              let tangMove = moveDx * tanX + moveDz * tanZ;
              if (Math.abs(tangMove) < moveLen * 0.18) {
                const aisleSign = (p.x >= 0 ? -1 : 1) * Math.sign(moveDz || 1);
                tangMove = (tangMove >= 0 ? 1 : aisleSign || 1) * moveLen * 0.65;
              }
              const arcStep = Math.sign(deltaAng || tangMove || 1) * Math.max(Math.abs(deltaAng), Math.min(Math.PI * 0.35, Math.abs(tangMove) / p.r));
              const newAng = startAng + arcStep;
              x1 = p.x + Math.cos(newAng) * p.r;
              z1 = p.z + Math.sin(newAng) * p.r;
            } else {
              const radX = x1 - p.x;
              const radZ = z1 - p.z;
              const radLen = Math.hypot(radX, radZ);
              if (radLen > 1e-4) {
                x1 = p.x + (radX / radLen) * p.r;
                z1 = p.z + (radZ / radLen) * p.r;
              } else {
                x1 = p.x + (p.x >= 0 ? -p.r : p.r);
                z1 = p.z;
              }
            }
          }
        }
      }

      // Solid Black Marble Altar (4.40m x 4.20m slab + pedestal) & Chessboard collision
      // Prevents the camera from passing down through either the chessboard OR the surrounding black marble altar rim
      const ALTAR_TOP_Y = 0.722;
      const ALTAR_HALF_X = 2.48; // 2.22m black marble slab half-width + 0.26m camera frustum near-clip margin
      const ALTAR_HALF_Z = 2.38; // 2.12m black marble slab half-depth + 0.26m camera frustum near-clip margin
      const BOARD_HALF_XZ = 1.66;
      if (Math.abs(targetPos.x) < 2.36 && Math.abs(targetPos.z) < 2.26) {
        const minTargetY =
          Math.abs(targetPos.x) < 1.56 && Math.abs(targetPos.z) < 1.56
            ? BOARD_SURFACE_Y + 0.05
            : ALTAR_TOP_Y + 0.05;
        if (targetPos.y < minTargetY) {
          targetPos.y = minTargetY;
        }
      }
      if (Math.abs(x1) < ALTAR_HALF_X && Math.abs(z1) < ALTAR_HALF_Z) {
        const isOverChessboard = Math.abs(x1) < BOARD_HALF_XZ && Math.abs(z1) < BOARD_HALF_XZ;
        const solidAltarTopY = isOverChessboard ? (BOARD_SURFACE_Y + 0.25) : (ALTAR_TOP_Y + 0.28); // 1.035m on board, 1.002m on black marble altar
        if (curPos.y < solidAltarTopY) {
          const wasInsideAltarFootprint =
            Boolean(prevPos) &&
            Math.abs(x0) < ALTAR_HALF_X - 0.005 &&
            Math.abs(z0) < ALTAR_HALF_Z - 0.005;
          const wasAboveAltarSlab =
            wasInsideAltarFootprint ||
            (Boolean(prevPos) && prevPos.y >= ALTAR_TOP_Y - 0.04) ||
            curPos.y >= ALTAR_TOP_Y - 0.10;
          if (wasAboveAltarSlab) {
            curPos.y = Math.max(curPos.y, solidAltarTopY);
          } else {
            const penX = ALTAR_HALF_X - Math.abs(x1);
            const penZ = ALTAR_HALF_Z - Math.abs(z1);
            if (penX < penZ) {
              x1 = (x1 >= 0 ? 1 : -1) * ALTAR_HALF_X;
            } else {
              z1 = (z1 >= 0 ? 1 : -1) * ALTAR_HALF_Z;
            }
          }
        }
      }

      // Solid Marble & Obsidian Chess Pieces collision during manual camera movement
      // (Bypassed when isAnimatingMove is true so automated duel/attack camera choreography never gets pinned between statues)
      if (
        !isAnimatingMove &&
        curPos.y < BOARD_SURFACE_Y + 0.85 &&
        typeof boardState === 'object' &&
        Array.isArray(boardState)
      ) {
        const pieceRad = 0.185;
        for (let r = 0; r < 8; r++) {
          const row = boardState[r];
          if (!row) continue;
          for (let c = 0; c < 8; c++) {
            const pc = row[c];
            if (!pc || !pc.mesh || !pc.mesh.parent) continue;
            const px = pc.mesh.position.x;
            const pz = pc.mesh.position.z;
            const pieceH = (typeof PIECE_HEIGHTS === 'object' && PIECE_HEIGHTS[pc.type]) ? PIECE_HEIGHTS[pc.type] : 0.42;
            const pieceTopY = pc.mesh.position.y + pieceH + 0.10;
            if (curPos.y >= pieceTopY) continue;

            let tPiece = 1.0;
            if (isContinuousStep) {
              tPiece = ((px - x0) * moveDx + (pz - z0) * moveDz) / moveLenSq;
              tPiece = Math.max(0.0, Math.min(1.0, tPiece));
            }
            const cxP = x0 + moveDx * tPiece;
            const czP = z0 + moveDz * tPiece;
            const dSegP = isContinuousStep ? Math.hypot(cxP - px, czP - pz) : Infinity;
            const dEndP = Math.hypot(x1 - px, z1 - pz);

            if (dSegP < pieceRad || dEndP < pieceRad) {
              if (
                prevPos &&
                prevPos.y >= pieceTopY - 0.08 &&
                Math.hypot(x0 - px, z0 - pz) < pieceRad * 0.85
              ) {
                curPos.y = Math.max(curPos.y, pieceTopY);
              } else {
                const radX = x1 - px;
                const radZ = z1 - pz;
                const radLen = Math.hypot(radX, radZ);
                if (radLen > 1e-4) {
                  x1 = px + (radX / radLen) * pieceRad;
                  z1 = pz + (radZ / radLen) * pieceRad;
                } else {
                  x1 = px + pieceRad;
                }
              }
            }
          }
        }
      }

      curPos.x = x1;
      curPos.z = z1;
      clampPointToCathedralRoom(curPos, false);

      // Update minimum column clearance telemetry across all 12 freestanding columns
      if (typeof window.__wizardChessTelemetry === 'object' && window.__wizardChessTelemetry) {
        let minClear = Infinity;
        for (const p of CATHEDRAL_SOLID_PILLARS) {
          if (!p.isColumn) continue;
          const d = Math.hypot(curPos.x - p.x, curPos.z - p.z);
          if (d < minClear) minClear = d;
        }
        window.__wizardChessTelemetry.lastColumnClearance = Number(minClear.toFixed(3));
        if (
          window.__wizardChessTelemetry.minColumnClearance === undefined ||
          minClear < window.__wizardChessTelemetry.minColumnClearance
        ) {
          window.__wizardChessTelemetry.minColumnClearance = Number(minClear.toFixed(3));
        }
      }
    }

    function createSculptedFlameTongueShader(cfg) {
      const uniforms = {
        uTime: { value: 0 },
        uZMin: { value: cfg.zMin },
        uZMax: { value: cfg.zMax },
        uLayerSeed: { value: cfg.layerSeed },
        uStrength: { value: cfg.strength },
        uOpacity: { value: cfg.opacity },
        uBaseColor: { value: new THREE.Color(...cfg.baseColor) },
        uMidColor: { value: new THREE.Color(...cfg.midColor) },
        uTipColor: { value: new THREE.Color(...cfg.tipColor) }
      };
      brazierFireUniforms.push(uniforms);

      return new THREE.ShaderMaterial({
        uniforms,
        vertexShader: `
          uniform float uTime;
          uniform float uZMin;
          uniform float uZMax;
          uniform float uLayerSeed;
          varying vec3 vLocalPos;
          varying vec3 vWorldPos;
          varying vec3 vWorldNormal;
          varying float vHeightNorm;

          void main() {
            vec3 pos = position;
            float h = clamp((pos.y - uZMin) / max(0.01, uZMax - uZMin), 0.0, 1.0);
            vHeightNorm = h;

            // Each brazier is centered at X = +/- 3.65, Z = 0.65 in local mesh space (world Z = 0.00)
            vec2 bCenter = vec2(sign(pos.x) * 3.65, 0.65);
            vec2 relXZ = vec2(pos.x, pos.z) - bCenter;

            // Distinct phase per sculpted tongue & fire layer so all 27 tongues dance independently
            float tonguePhase = relXZ.x * 14.0 + relXZ.y * 12.0 + uLayerSeed * 1.9;
            float sway = pow(h, 1.05);

            // Multi-frequency upward-propagating lateral flame wave (pinned at h = 0 in the logs)
            float waveX = sin(pos.y * 4.6 - uTime * 6.4 + tonguePhase) * 0.088
                        + cos(pos.y * 8.2 - uTime * 9.8 + tonguePhase * 1.35) * 0.048;
            float waveZ = cos(pos.y * 4.3 - uTime * 5.9 + tonguePhase * 1.15) * 0.088
                        + sin(pos.y * 7.8 - uTime * 9.1 + tonguePhase * 0.85) * 0.048;

            // Swirling thermal vortex twist + radial breathing around each brazier bowl
            float twistAngle = sin(uTime * 4.2 + pos.y * 4.5 + uLayerSeed) * 0.30 * sway;
            float cA = cos(twistAngle);
            float sA = sin(twistAngle);
            vec2 twistedXZ = vec2(relXZ.x * cA - relXZ.y * sA, relXZ.x * sA + relXZ.y * cA);
            float radialPulse = 1.0 + sin(uTime * 5.2 - h * 4.0 + tonguePhase) * 0.14 * sway;

            pos.x = bCenter.x + twistedXZ.x * radialPulse + waveX * sway;
            pos.z = bCenter.y + twistedXZ.y * radialPulse + waveZ * sway;

            // Active vertical flame-tongue licking (base h = 0 stays strictly anchored at uZMin)
            float lickStretch = 1.0 + (
              sin(uTime * 5.8 + tonguePhase * 1.3) * 0.22 +
              cos(uTime * 9.2 - tonguePhase * 0.9) * 0.12
            ) * smoothstep(0.05, 0.85, h);
            pos.y = uZMin + (pos.y - uZMin) * lickStretch;

            vLocalPos = pos;
            vec4 worldPosition = modelMatrix * vec4(pos, 1.0);
            vWorldPos = worldPosition.xyz;
            vWorldNormal = normalize(mat3(modelMatrix) * normal);
            gl_Position = projectionMatrix * viewMatrix * worldPosition;
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uZMin;
          uniform float uZMax;
          uniform float uLayerSeed;
          uniform float uStrength;
          uniform float uOpacity;
          uniform vec3 uBaseColor;
          uniform vec3 uMidColor;
          uniform vec3 uTipColor;
          varying vec3 vLocalPos;
          varying vec3 vWorldPos;
          varying vec3 vWorldNormal;
          varying float vHeightNorm;

          float hash3(vec3 p) {
            p = fract(p * vec3(443.897, 441.423, 437.195));
            p += dot(p, p.yzx + 19.19);
            return fract((p.x + p.y) * p.z);
          }

          float noise3(vec3 p) {
            vec3 i = floor(p);
            vec3 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(
                mix(hash3(i + vec3(0.0, 0.0, 0.0)), hash3(i + vec3(1.0, 0.0, 0.0)), f.x),
                mix(hash3(i + vec3(0.0, 1.0, 0.0)), hash3(i + vec3(1.0, 1.0, 0.0)), f.x),
                f.y
              ),
              mix(
                mix(hash3(i + vec3(0.0, 0.0, 1.0)), hash3(i + vec3(1.0, 0.0, 1.0)), f.x),
                mix(hash3(i + vec3(0.0, 1.0, 1.0)), hash3(i + vec3(1.0, 1.0, 1.0)), f.x),
                f.y
              ),
              f.z
            );
          }

          void main() {
            float h = clamp(vHeightNorm, 0.0, 1.0);
            vec3 V = normalize(cameraPosition - vWorldPos);
            vec3 N = normalize(vWorldNormal);

            // Real-time port of Cycles LayerWeight.Facing^2.4 gaseous feathering
            float facing = clamp(abs(dot(N, V)), 0.0, 1.0);
            float powFacing = pow(facing, 2.25);

            // Fast upward-convecting 3D flame turbulence that actively carves the flame tips
            float n1 = noise3(vec3(vLocalPos.x * 5.4, vLocalPos.y * 4.8 - uTime * 6.8, vLocalPos.z * 5.4 + uLayerSeed));
            float n2 = noise3(vec3(vLocalPos.x * 10.2 + 1.9, vLocalPos.y * 8.5 - uTime * 10.5, vLocalPos.z * 10.2 - uLayerSeed));
            float shimmer = mix(n1, n2, 0.45);

            // Dynamic tip erosion so flame tongues visibly lick up and recede
            float erodedH = clamp(h + (shimmer - 0.48) * 0.42 * smoothstep(0.08, 0.85, h), 0.0, 1.0);

            // Combine eroded height and (1.0 - facing) so grazing edges shift toward fiery orange-crimson
            float heatCoord = clamp(erodedH + (1.0 - facing) * 0.36 + (shimmer - 0.5) * 0.22, 0.0, 1.0);
            vec3 col = mix(uBaseColor, uMidColor, smoothstep(0.0, 0.45, heatCoord));
            col = mix(col, uTipColor, smoothstep(0.45, 0.90, heatCoord));

            float zAlpha = mix(0.96, 0.72, smoothstep(0.0, 0.68, erodedH)) * (1.0 - smoothstep(0.64, 0.98, erodedH));
            float baseSoft = smoothstep(0.0, 0.06, h);
            float flickerPulse = 0.76 + 0.48 * shimmer;
            float alpha = clamp(zAlpha * baseSoft * powFacing * uOpacity * flickerPulse, 0.0, 1.0);
            if (alpha < 0.004) discard;

            gl_FragColor = vec4(col * uStrength, alpha);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide
      });
    }

    function createCharredEmberLogsShader() {
      const uniforms = {
        uTime: { value: 0 }
      };
      brazierFireUniforms.push(uniforms);

      return new THREE.ShaderMaterial({
        uniforms,
        vertexShader: `
          varying vec3 vLocalPos;
          varying vec3 vWorldNormal;
          void main() {
            vLocalPos = position;
            vWorldNormal = normalize(mat3(modelMatrix) * normal);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uTime;
          varying vec3 vLocalPos;
          varying vec3 vWorldNormal;

          float hash3(vec3 p) {
            p = fract(p * vec3(443.897, 441.423, 437.195));
            p += dot(p, p.yzx + 19.19);
            return fract((p.x + p.y) * p.z);
          }

          float noise3(vec3 p) {
            vec3 i = floor(p);
            vec3 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(
                mix(hash3(i + vec3(0.0, 0.0, 0.0)), hash3(i + vec3(1.0, 0.0, 0.0)), f.x),
                mix(hash3(i + vec3(0.0, 1.0, 0.0)), hash3(i + vec3(1.0, 1.0, 0.0)), f.x),
                f.y
              ),
              mix(
                mix(hash3(i + vec3(0.0, 0.0, 1.0)), hash3(i + vec3(1.0, 0.0, 1.0)), f.x),
                mix(hash3(i + vec3(0.0, 1.0, 1.0)), hash3(i + vec3(1.0, 1.0, 1.0)), f.x),
                f.y
              ),
              f.z
            );
          }

          void main() {
            // Dark charred timber bark (#0B0807) fissured with glowing incandescent 2200K orange cracks & glowing coal bed base
            float nCrack = noise3(vLocalPos * 18.0);
            float nFine = noise3(vLocalPos * 38.0 + vec3(0.0, uTime * 0.25, 0.0));
            float pulse = 0.88 + 0.12 * sin(uTime * 2.3 + vLocalPos.x * 4.0 + vLocalPos.z * 4.0);

            // Lower coal cone (y < 0.59) vs upper charred logs (y >= 0.59)
            float isCoalBed = 1.0 - smoothstep(0.56, 0.61, vLocalPos.y);
            float crackMask = smoothstep(0.68, 0.88, nCrack * 0.7 + nFine * 0.3);
            float underGlow = clamp(-vWorldNormal.y * 0.45 + 0.35, 0.0, 1.0) * smoothstep(0.72, 0.56, vLocalPos.y);

            vec3 charBark = vec3(0.035, 0.025, 0.020);
            vec3 emberOrange = vec3(1.0, 0.36, 0.04) * 1.45 * pulse;
            vec3 hotCoal = vec3(1.0, 0.58, 0.12) * 1.65 * pulse;

            float emberWeight = clamp(isCoalBed * (0.45 + 0.55 * nFine) + crackMask * 0.85 + underGlow * 0.45, 0.0, 1.0);
            vec3 col = mix(charBark, emberOrange, emberWeight);
            col = mix(col, hotCoal, smoothstep(0.72, 0.96, emberWeight));

            gl_FragColor = vec4(col, 1.0);
          }
        `
      });
    }

    function createBrazierWarmGlowHalos() {
      const glowTex = createSoftGlowTexture();
      const brazierCenters = [
        { x: -3.65, y: 0.56, z: 0.00, seed: 1.3 },
        { x: 3.65, y: 0.56, z: 0.00, seed: 5.8 }
      ];

      for (const b of brazierCenters) {
        // Layer 1: Inner warm hearth core glow halo centered in the flame body
        const coreGlowMat = new THREE.SpriteMaterial({
          map: glowTex,
          color: 0xffb866,
          transparent: true,
          opacity: 0.42,
          depthWrite: false,
          blending: THREE.AdditiveBlending
        });
        const coreSprite = new THREE.Sprite(coreGlowMat);
        coreSprite.position.set(b.x, b.y + 0.28, b.z);
        coreSprite.scale.set(1.15, 1.25, 1.0);
        coreSprite.userData = { baseOpacity: 0.42, seed: b.seed };
        scene.add(coreSprite);
        brazierGlowSprites.push(coreSprite);

        // Layer 2: Wide, soft atmospheric warm glow halo bathing the surrounding air & ironwork
        const haloGlowMat = new THREE.SpriteMaterial({
          map: glowTex,
          color: 0xff8524,
          transparent: true,
          opacity: 0.28,
          depthWrite: false,
          blending: THREE.AdditiveBlending
        });
        const haloSprite = new THREE.Sprite(haloGlowMat);
        haloSprite.position.set(b.x, b.y + 0.38, b.z);
        haloSprite.scale.set(2.45, 2.30, 1.0);
        haloSprite.userData = { baseOpacity: 0.28, seed: b.seed + 2.1 };
        scene.add(haloSprite);
        brazierGlowSprites.push(haloSprite);
      }
    }

    createBrazierWarmGlowHalos();

    // Consolidated Window Point Lights (4 side-aisle + 2 end-wall lights instead of 22 separate PointLights;
    // fine local window & column raking relief is evaluated analytically in applyCathedralStoneRealismShader)
    const cathedralWindowLights = [];
    for (const wz of [-8.8, 8.2]) {
      for (const sideSign of [-1, 1]) {
        const winLight = new THREE.PointLight(0x90beff, 4.2, 16.5, 1.35);
        winLight.position.set(sideSign * 5.3, 4.1, wz);
        winLight.userData.baseIntensity = 4.2;
        scene.add(winLight);
        cathedralWindowLights.push(winLight);
      }
    }
    const northWinLight = new THREE.PointLight(0x9bc4ff, 6.4, 20.0, 1.30);
    northWinLight.position.set(0, 5.2, -18.2);
    northWinLight.userData.baseIntensity = 6.4;
    scene.add(northWinLight);
    cathedralWindowLights.push(northWinLight);

    const southWinLight = new THREE.PointLight(0xffb85c, 6.4, 20.0, 1.30);
    southWinLight.position.set(0, 5.2, 18.2);
    southWinLight.userData.baseIntensity = 6.4;
    scene.add(southWinLight);
    cathedralWindowLights.push(southWinLight);

    // Impact Flash Light (kept visible=true with intensity=0 when idle so Three.js never recompiles shaders mid-attack!)
    const impactFlashLight = new THREE.PointLight(0xffb74d, 0, 6.0, 1.5);
    impactFlashLight.visible = true;
    scene.add(impactFlashLight);

    // =========================================================================
    // Materials for White & Black Sculpted Stone Chess Pieces
    // =========================================================================
    const whitePieceMat = new THREE.MeshStandardMaterial({
      color: 0xe6dfd0,
      roughness: 0.34,
      metalness: 0.06
    });

    const blackPieceMat = new THREE.MeshStandardMaterial({
      color: 0x222630,
      roughness: 0.28,
      metalness: 0.24
    });

    const goldTrimMat = new THREE.MeshStandardMaterial({
      color: 0xd4af37,
      roughness: 0.26,
      metalness: 0.86
    });

    const forgedSteelMat = new THREE.MeshStandardMaterial({
      color: 0xdce4ee,
      roughness: 0.20,
      metalness: 0.88,
      emissive: 0x222832,
      emissiveIntensity: 0.25
    });

    // =========================================================================
    // Asset Loading (Cathedral GLB + 12 Rigged Piece GLBs)
    // =========================================================================
    const gltfLoader = new GLTFLoader();
    const pieceTemplates = {};
    const vitezPieceTemplates = {};
    const srpskiPieceTemplates = {};
    const klasicniPieceTemplates = {};
    const boardFitLoadPromises = {};
    let loadBoardFitSetLazy = null;
    const activeMixers = [];
    const shatterDebris = [];
    const clock = new THREE.Clock();
    let activePieceSet = 'klasicni';
    let desiredPieceSet = 'klasicni';
    let initialAssetsLoaded = false;
    const stoneTextureSize = 128;
    const stoneTextureData = new Uint8Array(stoneTextureSize * stoneTextureSize * 4);
    for (let y = 0; y < stoneTextureSize; y++) {
      for (let x = 0; x < stoneTextureSize; x++) {
        const index = (y * stoneTextureSize + x) * 4;
        const broadGrain = Math.sin(x * 0.17 + Math.sin(y * 0.09)) * 5 + Math.sin(y * 0.31) * 3;
        const noise = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
        const fineGrain = (noise - Math.floor(noise)) * 22 - 11;
        const value = Math.max(0, Math.min(255, Math.round(224 + broadGrain + fineGrain)));
        stoneTextureData[index] = value;
        stoneTextureData[index + 1] = value;
        stoneTextureData[index + 2] = value;
        stoneTextureData[index + 3] = 255;
      }
    }
    const medievalStoneTexture = new THREE.DataTexture(
      stoneTextureData,
      stoneTextureSize,
      stoneTextureSize,
      THREE.RGBAFormat
    );
    medievalStoneTexture.wrapS = THREE.RepeatWrapping;
    medievalStoneTexture.wrapT = THREE.RepeatWrapping;
    medievalStoneTexture.repeat.set(2, 2);
    medievalStoneTexture.needsUpdate = true;
    const pieceSetMaterials = {
      bronze: new THREE.MeshStandardMaterial({ color: 0x9b713a, roughness: 0.34, metalness: 0.76 }),
      gold: new THREE.MeshStandardMaterial({ color: 0xd4af67, roughness: 0.28, metalness: 0.82 }),
      darkBronze: new THREE.MeshStandardMaterial({ color: 0x4c3928, roughness: 0.4, metalness: 0.68 }),
      dragonScale: new THREE.MeshStandardMaterial({ color: 0x28685b, roughness: 0.3, metalness: 0.48 }),
      dragonAccent: new THREE.MeshStandardMaterial({ color: 0x51b59a, roughness: 0.26, metalness: 0.55 }),
      dragonDark: new THREE.MeshStandardMaterial({ color: 0x183932, roughness: 0.38, metalness: 0.42 }),
      dragonGold: new THREE.MeshStandardMaterial({ color: 0xd19a48, roughness: 0.3, metalness: 0.8 }),
      dragonPawnMarkWhite: new THREE.MeshBasicMaterial({ color: 0xe6dfd0, side: THREE.DoubleSide }),
      dragonPawnMarkBlack: new THREE.MeshBasicMaterial({ color: 0x111318, side: THREE.DoubleSide }),
      medievalWhiteStone: new THREE.MeshStandardMaterial({
        color: 0xe9e3d6,
        map: medievalStoneTexture,
        bumpMap: medievalStoneTexture,
        bumpScale: 0.012,
        roughness: 0.76,
        metalness: 0.025
      }),
      medievalBlackStone: new THREE.MeshStandardMaterial({
        color: 0x454950,
        map: medievalStoneTexture,
        bumpMap: medievalStoneTexture,
        bumpScale: 0.014,
        roughness: 0.74,
        metalness: 0.035
      }),
      medievalIron: new THREE.MeshStandardMaterial({ color: 0x59616a, roughness: 0.32, metalness: 0.58 }),
      medievalBlackIron: new THREE.MeshStandardMaterial({ color: 0x30343a, roughness: 0.4, metalness: 0.52 }),
      medievalLeather: new THREE.MeshStandardMaterial({ color: 0x59402f, roughness: 0.72, metalness: 0.04 }),
      medievalSkin: new THREE.MeshStandardMaterial({ color: 0xb98568, roughness: 0.9, metalness: 0 })
    };

    const boardGroup = new THREE.Group();
    scene.add(boardGroup);
    const squareHighlightsGroup = new THREE.Group();
    scene.add(squareHighlightsGroup);
    const hintHighlightsGroup = new THREE.Group();
    scene.add(hintHighlightsGroup);
    let activeHintCoords = null;
    const selectedPieceAura = new THREE.Group();
    selectedPieceAura.name = 'selected-piece-aura';
    const selectionAuraMaterial = new THREE.MeshBasicMaterial({
      color: 0xffd76a,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false
    });
    const selectionAuraRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.19, 0.012, 8, 48),
      selectionAuraMaterial
    );
    selectionAuraRing.rotation.x = Math.PI / 2;
    selectionAuraRing.position.y = BOARD_SURFACE_Y + 0.025;
    selectedPieceAura.add(selectionAuraRing);
    const selectionInnerRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.155, 0.004, 6, 48),
      selectionAuraMaterial
    );
    selectionInnerRing.rotation.x = Math.PI / 2;
    selectionInnerRing.position.y = BOARD_SURFACE_Y + 0.026;
    selectedPieceAura.add(selectionInnerRing);
    const selectionMarkerGeometry = new THREE.OctahedronGeometry(0.025, 0);
    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * Math.PI * 2;
      const marker = new THREE.Mesh(selectionMarkerGeometry, selectionAuraMaterial);
      marker.position.set(
        Math.cos(angle) * 0.19,
        BOARD_SURFACE_Y + 0.045,
        Math.sin(angle) * 0.19
      );
      selectedPieceAura.add(marker);
    }
    selectedPieceAura.visible = false;
    scene.add(selectedPieceAura);
    const boardSquareMeshes = [];
    let lightSqMat = null;
    let darkSqMat = null;
    let boardRimMat = null;

    function buildChessBoardGrid() {
      const tileH = 0.036;
      const sqGeo = new THREE.BoxGeometry(BOARD_SQ_SIZE * 0.985, tileH, BOARD_SQ_SIZE * 0.985);
      lightSqMat = new THREE.MeshStandardMaterial({
        color: 0xdcd3c2,
        roughness: 0.38,
        metalness: 0.06
      });
      darkSqMat = new THREE.MeshStandardMaterial({
        color: 0x14171f,
        roughness: 0.28,
        metalness: 0.18
      });
      boardRimMat = goldTrimMat.clone();

      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const isLight = (r + c) % 2 === 0;
          const sqMesh = new THREE.Mesh(sqGeo, isLight ? lightSqMat : darkSqMat);
          const pos = boardToWorld(r, c);
          sqMesh.position.set(pos.x, BOARD_SURFACE_Y - tileH * 0.5, pos.z);
          sqMesh.receiveShadow = true;
          sqMesh.userData = { r, c, isSquare: true };
          boardGroup.add(sqMesh);
          boardSquareMeshes.push(sqMesh);
        }
      }

      // Sculpted Border Frame around the 8x8 tiles (uses dedicated boardRimMat so piece goldTrimMat stays gold)
      const halfB = 4.0 * BOARD_SQ_SIZE;
      const rimW = 0.06;
      const rimH = 0.042;
      const horizGeo = new THREE.BoxGeometry(halfB * 2 + rimW * 2, rimH, rimW);
      const vertGeo = new THREE.BoxGeometry(rimW, rimH, halfB * 2);
      for (const s of [-1, 1]) {
        const hBar = new THREE.Mesh(horizGeo, boardRimMat);
        hBar.position.set(0, BOARD_SURFACE_Y - rimH * 0.45, s * (halfB + rimW * 0.5));
        hBar.receiveShadow = true;
        boardGroup.add(hBar);

        const vBar = new THREE.Mesh(vertGeo, boardRimMat);
        vBar.position.set(s * (halfB + rimW * 0.5), BOARD_SURFACE_Y - rimH * 0.45, 0);
        vBar.receiveShadow = true;
        boardGroup.add(vBar);
      }
    }

    buildChessBoardGrid();

    // =========================================================================
    // Native Baked Wall/Column Stone (Original Ashlar) & Floor Stone (Abbey Flagstone)
    // =========================================================================
    const WALL_STONE_LOOKS = [
      {
        name: 'Original Ashlar',
        fullName: 'Original Ashlar',
        useOriginalBaked: true,
        roughness: 0.78,
        normalScale: 1.18,
        colNormalScale: 1.06
      }
    ];

    const FLOOR_STONE_LOOKS = [
      {
        name: 'Abbey Flagstone',
        fullName: 'Abbey Flagstone',
        useOriginalBaked: true,
        roughness: 0.80,
        metalness: 0.02,
        normalScale: 1.18
      }
    ];

    let currentWallStoneLookIdx = 0;
    let currentFloorStoneLookIdx = 0;
    const cathedralWallMats = [];
    const cathedralColumnMats = [];
    const cathedralFloorMats = [];

    // Precomputed 128x128 tileable micro-chisel grain DataTexture (replaces 32 per-pixel 3D hashes every frame)
    const stoneMicroGrainTex = (() => {
      const size = 128;
      const data = new Uint8Array(size * size * 4);
      const fract = (v) => v - Math.floor(v);
      const hash2 = (x, y, s) => fract(Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453);
      const smoothNoise = (u, v, period, seed) => {
        const gx = u * period;
        const gy = v * period;
        const x0 = Math.floor(gx) % period;
        const y0 = Math.floor(gy) % period;
        const x1 = (x0 + 1) % period;
        const y1 = (y0 + 1) % period;
        const fx = gx - Math.floor(gx);
        const fy = gy - Math.floor(gy);
        const sx = fx * fx * (3 - 2 * fx);
        const sy = fy * fy * (3 - 2 * fy);
        const n00 = hash2(x0, y0, seed);
        const n10 = hash2(x1, y0, seed);
        const n01 = hash2(x0, y1, seed);
        const n11 = hash2(x1, y1, seed);
        return (n00 + (n10 - n00) * sx) * (1 - sy) + (n01 + (n11 - n01) * sx) * sy;
      };
      for (let y = 0; y < size; y++) {
        const v = y / size;
        for (let x = 0; x < size; x++) {
          const u = x / size;
          const mG1 = smoothNoise(u, v, 24, 1.7);
          const mG2 = smoothNoise(u, v, 64, 7.3);
          const idx = (y * size + x) * 4;
          data[idx] = Math.max(0, Math.min(255, Math.round(mG1 * 255)));
          data[idx + 1] = Math.max(0, Math.min(255, Math.round(mG2 * 255)));
          data[idx + 2] = Math.max(0, Math.min(255, Math.round((0.5 + (mG1 - mG2) * 0.7) * 255)));
          data[idx + 3] = 255;
        }
      }
      const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.generateMipmaps = true;
      tex.needsUpdate = true;
      return tex;
    })();

    // =========================================================================
    // Realism Stone Shader Enhancement (inspired by 0beqz/realism-effects HBAO/HBIL
    // & gkjohnson/three-gpu-pathtracer Cavity Micro-Occlusion + Specular Occlusion)
    // =========================================================================
    function applyCathedralStoneRealismShader(mat, isFloor = false) {
      if (!mat || mat.userData.hasRealismStoneShader) return;
      mat.userData.hasRealismStoneShader = true;
      mat.customProgramCacheKey = () => (isFloor ? 'cathedral-floor-realism-v3' : 'cathedral-stone-realism-v3');

      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uCavityStrength = { value: isFloor ? 0.58 : 0.72 };
        shader.uniforms.uMicroDetailStrength = { value: isFloor ? 0.14 : 0.18 };
        shader.uniforms.uFireBounceStrength = { value: isFloor ? 0.16 : 0.24 };
        shader.uniforms.uMicroGrainMap = { value: stoneMicroGrainTex };

        shader.vertexShader = shader.vertexShader.replace(
          '#include <common>',
          `#include <common>
          varying vec3 vStoneWorldPos;`
        );
        shader.vertexShader = shader.vertexShader.replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          vStoneWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );

        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <common>',
          `#include <common>
          varying vec3 vStoneWorldPos;
          uniform float uCavityStrength;
          uniform float uMicroDetailStrength;
          uniform float uFireBounceStrength;
          uniform sampler2D uMicroGrainMap;`
        );

        // Extract normal-map slope magnitude for Mortar/Crevice Cavity AO & Specular Micro-Occlusion,
        // plus precomputed tileable micro-chisel grain lookup (zero per-pixel 3D hash loops!).
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <normal_fragment_maps>',
          `float stoneCavityAO = 1.0;
          #include <normal_fragment_maps>
          #ifdef USE_NORMALMAP_TANGENTSPACE
            vec2 rawNrmXY = texture2D(normalMap, vNormalMapUv).xy * 2.0 - 1.0;
            float slopeSq = dot(rawNrmXY, rawNrmXY);
            stoneCavityAO = clamp(1.0 - slopeSq * uCavityStrength, 0.36, 1.0);
          #endif
          vec2 microUv = (vStoneWorldPos.xz + vStoneWorldPos.xy * 0.618) * 0.85;
          vec3 mgSample = texture2D(uMicroGrainMap, microUv).rgb - 0.5;
          float mG1 = mgSample.r;
          float mG2 = mgSample.g;
          vec3 microPerturb = vec3(mG1, mG2, mgSample.b) * uMicroDetailStrength;
          normal = normalize(normal + microPerturb * 0.22);
          diffuseColor.rgb *= mix(0.92, 1.07, clamp(0.5 + (mG1 * 0.65 + mG2 * 0.35), 0.0, 1.0));
          diffuseColor.rgb *= mix(1.0, stoneCavityAO, 0.68);
          roughnessFactor = clamp(roughnessFactor + (1.0 - stoneCavityAO) * 0.34 - mG1 * 0.06, 0.14, 0.99);`
        );

        // Add Horizon-Based Indirect Bounce (HBIL) from the twin fire cauldrons & upper lancet windows,
        // and apply Specular Micro-Occlusion in mortar crevices so grooves never have plastic shine.
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
          reflectedLight.directDiffuse *= mix(1.0, stoneCavityAO, 0.45);
          reflectedLight.indirectDiffuse *= stoneCavityAO;
          reflectedLight.directSpecular *= stoneCavityAO * stoneCavityAO;
          reflectedLight.indirectSpecular *= stoneCavityAO * stoneCavityAO;

          // Physical multi-bounce warm firelight GI from the twin atrium braziers & flanking columns
          vec3 toBrazierL = vec3(-3.65, 1.35, 0.0) - vStoneWorldPos;
          vec3 toBrazierR = vec3(3.65, 1.35, 0.0) - vStoneWorldPos;
          float distSqL = dot(toBrazierL, toBrazierL) + 2.6;
          float distSqR = dot(toBrazierR, toBrazierR) + 2.6;
          vec3 wNormal = inverseTransformDirection(normal, viewMatrix);
          float bounceL = max(0.0, dot(wNormal, normalize(toBrazierL)) * 0.65 + 0.35) / distSqL;
          float bounceR = max(0.0, dot(wNormal, normalize(toBrazierR)) * 0.65 + 0.35) / distSqR;
          vec3 fireBounceGI = vec3(1.0, 0.54, 0.20) * (bounceL + bounceR) * 5.2 * uFireBounceStrength * stoneCavityAO;

          // Analytic raking window-sill & end-wall grazing light (replaces 14 static PointLights at zero BRDF cost)
          vec3 toSideWin = vec3(sign(vStoneWorldPos.x) * 6.8, 3.8, vStoneWorldPos.z) - vStoneWorldPos;
          float sideWinDistSq = dot(toSideWin, toSideWin) + 3.2;
          float sideWinGraze = max(0.0, dot(wNormal, normalize(toSideWin)) * 0.75 + 0.25) / sideWinDistSq;
          vec3 windowGrazeGI = vec3(0.84, 0.89, 0.96) * sideWinGraze * 0.95 * stoneCavityAO;
          reflectedLight.indirectDiffuse += (fireBounceGI + windowGrazeGI) * diffuseColor.rgb;`
        );
      };
      mat.needsUpdate = true;
    }

    function setWallStoneLook() {
      currentWallStoneLookIdx = 0;
      const cfg = WALL_STONE_LOOKS[0];

      for (const mat of cathedralWallMats) {
        mat.map = mat.userData.origMap || mat.map;
        mat.normalMap = mat.userData.origNormalMap || mat.normalMap;
        mat.roughnessMap = mat.userData.origRoughnessMap || mat.roughnessMap;
        mat.emissiveMap = mat.userData.origEmissiveMap || null;
        mat.emissiveIntensity = 0.08;
        mat.roughness = cfg.roughness;
        mat.metalness = 0.02;
        if ('envMapIntensity' in mat) mat.envMapIntensity = 0.45;
        if (mat.color) mat.color.setRGB(1, 1, 1);
        if (mat.normalScale) mat.normalScale.set(cfg.normalScale, cfg.normalScale);
        mat.needsUpdate = true;
      }

      for (const mat of cathedralColumnMats) {
        mat.map = mat.userData.origMap || mat.map;
        mat.normalMap = mat.userData.origNormalMap || mat.normalMap;
        mat.roughnessMap = mat.userData.origRoughnessMap || mat.roughnessMap;
        mat.emissiveMap = mat.userData.origEmissiveMap || null;
        mat.emissiveIntensity = 0.08;
        mat.roughness = cfg.roughness;
        mat.metalness = 0.02;
        if ('envMapIntensity' in mat) mat.envMapIntensity = 0.48;
        if (mat.color) mat.color.setRGB(1, 1, 1);
        if (mat.normalScale) mat.normalScale.set(cfg.colNormalScale, cfg.colNormalScale);
        mat.needsUpdate = true;
      }

      return { index: 0, name: cfg.name, fullName: cfg.fullName };
    }

    function setFloorStoneLook() {
      currentFloorStoneLookIdx = 0;
      const cfg = FLOOR_STONE_LOOKS[0];

      for (const mat of cathedralFloorMats) {
        mat.map = mat.userData.origMap || mat.map;
        mat.normalMap = mat.userData.origNormalMap || mat.normalMap;
        mat.roughnessMap = mat.userData.origRoughnessMap || mat.roughnessMap;
        mat.emissiveMap = mat.userData.origEmissiveMap || null;
        mat.emissiveIntensity = 0.06;
        mat.roughness = cfg.roughness;
        mat.metalness = cfg.metalness;
        if (mat.color) mat.color.setRGB(1, 1, 1);
        if ('envMapIntensity' in mat) mat.envMapIntensity = 0.36;
        if (mat.normalScale) mat.normalScale.set(cfg.normalScale, cfg.normalScale);
        mat.needsUpdate = true;
      }

      return { index: 0, name: cfg.name, fullName: cfg.fullName };
    }

    function nextWallStoneLook() {
      return setWallStoneLook(0);
    }
    function prevWallStoneLook() {
      return setWallStoneLook(0);
    }
    function nextFloorStoneLook() {
      return setFloorStoneLook(0);
    }
    function prevFloorStoneLook() {
      return setFloorStoneLook(0);
    }

    async function loadAllAssets() {
      const loaderBar = document.getElementById('loader-bar');
      const loaderText = document.getElementById('loader-text');

      const BOARD_FIT_SET_ENTRIES = [
        ['vitez', vitezPieceTemplates, 'medieval'],
        ['srpski', srpskiPieceTemplates, 'medieval'],
        ['klasicni', klasicniPieceTemplates, 'classic']
      ];

      async function loadGltfModel(baseName) {
        let arrayBuffer = null;
        try {
          const resB64 = await fetch(`./assets/glb/${baseName}.glb.gz.b64`);
          if (resB64.ok) {
            const b64Text = (await resB64.text()).trim();
            if (b64Text.length > 64) {
              const binStr = atob(b64Text);
              const gzBytes = new Uint8Array(binStr.length);
              for (let i = 0; i < binStr.length; i++) {
                gzBytes[i] = binStr.charCodeAt(i);
              }
              const ds = new DecompressionStream('gzip');
              const stream = new Blob([gzBytes]).stream().pipeThrough(ds);
              arrayBuffer = await new Response(stream).arrayBuffer();
            }
          }
        } catch (e) {}

        if (!arrayBuffer) {
          const resGlb = await fetch(`./assets/glb/${baseName}.glb`);
          if (!resGlb.ok) throw new Error(`Failed to fetch ${baseName}`);
          arrayBuffer = await resGlb.arrayBuffer();
        }

        return new Promise((resolve, reject) => {
          gltfLoader.parse(arrayBuffer, './assets/glb/', (gltf) => resolve(gltf), (err) => reject(err));
        });
      }

      loadBoardFitSetLazy = function ensureBoardFitPieceSetLoaded(targetSetId, onItemLoaded = null) {
        const entry = BOARD_FIT_SET_ENTRIES.find(([id]) => id === targetSetId);
        if (!entry) return Promise.resolve(false);
        const [setId, templates, modelPrefix] = entry;
        const alreadyLoaded = PIECE_TYPES.every(
          (t) => Boolean(templates[`${t}_w`]?.scene && templates[`${t}_b`]?.scene)
        );
        if (alreadyLoaded) return Promise.resolve(true);
        if (boardFitLoadPromises[setId]) return boardFitLoadPromises[setId];

        const tasks = [];
        for (const type of PIECE_TYPES) {
          for (const color of ['w', 'b']) {
            const folder = color === 'w' ? 'bele' : 'crne';
            tasks.push(
              loadGltfModel(`${setId}/${folder}/${modelPrefix}_${type}`).then(
                (gltf) => {
                  templates[`${type}_${color}`] = {
                    scene: gltf.scene,
                    animations: gltf.animations || []
                  };
                  if (onItemLoaded) {
                    onItemLoaded(`Učitana figura (${setId}): ${type}...`);
                  }
                },
                (err) => {
                  console.warn(`${setId} piece load warning (${color}_${type}):`, err);
                  if (onItemLoaded) {
                    onItemLoaded(`Učitana figura (${setId}): ${type}`);
                  }
                }
              )
            );
          }
        }

        boardFitLoadPromises[setId] = Promise.all(tasks).then(() => {
          const allLoaded = PIECE_TYPES.every(
            (t) => Boolean(templates[`${t}_w`]?.scene && templates[`${t}_b`]?.scene)
          );
          if (!allLoaded) {
            delete boardFitLoadPromises[setId];
            return false;
          }
          return true;
        });
        return boardFitLoadPromises[setId];
      };

      let totalItems = 1 + PIECE_TYPES.length;
      let loadedCount = 0;

      function bumpProgress(label) {
        loadedCount++;
        const pct = Math.min(100, Math.round((loadedCount / totalItems) * 100));
        if (loaderBar) loaderBar.style.width = `${pct}%`;
        if (loaderText) loaderText.textContent = label;
      }

      // Instantiate custom GLSL shaders for the 3 sculpted brazier flame layers & charred ember logs
      const flameCoreShader = createSculptedFlameTongueShader({
        baseColor: [1.0, 0.96, 0.72],
        midColor: [1.0, 0.64, 0.12],
        tipColor: [1.0, 0.36, 0.03],
        strength: 1.85,
        opacity: 0.92,
        zMin: 0.60,
        zMax: 1.64,
        layerSeed: 0.0
      });
      const flameMidShader = createSculptedFlameTongueShader({
        baseColor: [1.0, 0.78, 0.25],
        midColor: [1.0, 0.40, 0.04],
        tipColor: [0.92, 0.16, 0.01],
        strength: 1.35,
        opacity: 0.82,
        zMin: 0.60,
        zMax: 1.52,
        layerSeed: 2.1
      });
      const flameOuterShader = createSculptedFlameTongueShader({
        baseColor: [1.0, 0.45, 0.06],
        midColor: [0.88, 0.18, 0.015],
        tipColor: [0.45, 0.03, 0.002],
        strength: 0.95,
        opacity: 0.68,
        zMin: 0.60,
        zMax: 1.36,
        layerSeed: 4.4
      });
      const charredEmberLogsShader = createCharredEmberLogsShader();

      // 1. Load Native Full-Height Cathedral Environment (shifted by z = -0.65 so the Obsidian Altar is centered at 0, 0.7215, 0)
      const maxAniso = renderer.capabilities.getMaxAnisotropy() || 8;
      await new Promise((resolve) => {
        loadGltfModel('option8_cathedral').then(
          (gltf) => {
            cathedralRoot = gltf.scene;
            cathedralRoot.position.set(0, 0, -0.65);

            cathedralRoot.traverse((child) => {
              if (!child.isMesh) return;
              child.receiveShadow = true;
              const meshName = child.name || '';
              const mNameFirst = (Array.isArray(child.material) ? child.material[0]?.name : child.material?.name) || '';

              if (meshName.includes('Brazier_Flame_Core') || mNameFirst.includes('Flame_Core')) {
                child.material = flameCoreShader;
                child.castShadow = false;
                child.receiveShadow = false;
                child.renderOrder = 12;
                return;
              }
              if (meshName.includes('Brazier_Flame_Mid') || mNameFirst.includes('Flame_Mid')) {
                stripIcosphereSparksFromFlameGeometry(child.geometry);
                child.material = flameMidShader;
                child.castShadow = false;
                child.receiveShadow = false;
                child.renderOrder = 11;
                return;
              }
              if (meshName.includes('Brazier_Flame_Outer') || mNameFirst.includes('Flame_Outer')) {
                child.material = flameOuterShader;
                child.castShadow = false;
                child.receiveShadow = false;
                child.renderOrder = 10;
                return;
              }
              if (meshName.includes('Embers_Logs') || mNameFirst.includes('Ember')) {
                child.material = charredEmberLogsShader;
                child.castShadow = false;
                child.receiveShadow = false;
                return;
              }

              // Only the central Obsidian Altar casts real-time directional shadows;
              // cathedral columns/walls/ceiling and twin braziers use baked 3D Chiaroscuro & BVH ray-traced AO
              // so they never project clipped or directional shadows across the floor.
              const isShadowCasterProp =
                meshName.includes('Obsidian_Altar') ||
                meshName.includes('Altar_Golden_Runes');

              const mats = Array.isArray(child.material) ? child.material : [child.material];
              for (const mat of mats) {
                if (!mat) continue;
                const mName = mat.name || '';
                const isAmberGlass =
                  mName.includes('Amber') ||
                  mName.includes('Narthex_Amber') ||
                  meshName.includes('Narthex_Amber');
                const isGlass =
                  isAmberGlass ||
                  mName.includes('Glass') ||
                  mName.includes('Lancet') ||
                  mName.includes('Rose') ||
                  meshName.includes('Glass') ||
                  meshName.includes('Window');
                const isRay = mName.includes('GodRay') || meshName.includes('GodRay');

                for (const texKey of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap']) {
                  if (mat[texKey]) {
                    mat[texKey].anisotropy = maxAniso;
                    mat[texKey].needsUpdate = true;
                  }
                }

                // Preserve native 1024x1024 GLB-baked textures before any look switching
                if (!mat.userData.origCaptured) {
                  mat.userData.origCaptured = true;
                  mat.userData.origMap = mat.map || null;
                  mat.userData.origNormalMap = mat.normalMap || null;
                  mat.userData.origRoughnessMap = mat.roughnessMap || null;
                  mat.userData.origEmissiveMap = mat.emissiveMap || null;
                }

                if (mat.normalMap && mat.normalScale) {
                  const isDoorMat = mName.includes('Oak') || mName.includes('Door') || meshName.includes('Door');
                  const nScale = isDoorMat ? 1.05 : 1.15;
                  mat.normalScale.set(nScale, nScale);
                }

                if (isAmberGlass) {
                  mat.vertexColors = false;
                  mat.color = new THREE.Color(0xffe6b8);
                  mat.emissive = new THREE.Color(0xffa033);
                  mat.emissiveIntensity = 2.45;
                  mat.roughness = 0.15;
                  mat.metalness = 0.0;
                  mat.side = THREE.DoubleSide;
                  child.castShadow = false;
                } else if (isGlass) {
                  mat.vertexColors = false;
                  mat.color = new THREE.Color(0xdbeeff);
                  mat.emissive = new THREE.Color(0x68a8ff);
                  mat.emissiveIntensity = 2.65;
                  mat.roughness = 0.15;
                  mat.metalness = 0.0;
                  mat.side = THREE.DoubleSide;
                  child.castShadow = false;
                } else if (isRay) {
                  child.visible = false;
                  child.castShadow = false;
                  child.receiveShadow = false;
                } else {
                  if (mat.map) {
                    mat.vertexColors = true;
                  }
                  child.castShadow = isShadowCasterProp;

                  // Register Wall, Column/Arch/Plinth, and Floor stone materials for live 6-look switching & Realism Shader
                  if (mName.includes('Floor') || mName.includes('Flagstone') || meshName.includes('Floor')) {
                    applyCathedralStoneRealismShader(mat, true);
                    if (!cathedralFloorMats.includes(mat)) cathedralFloorMats.push(mat);
                    if (!sceneThemeMaterials.includes(mat)) sceneThemeMaterials.push(mat);
                  } else if (
                    mName.includes('Column_Stone') ||
                    mName.includes('Tracery') ||
                    meshName.includes('Plinth') ||
                    meshName.includes('Tracery')
                  ) {
                    applyCathedralStoneRealismShader(mat, false);
                    if (!cathedralColumnMats.includes(mat)) cathedralColumnMats.push(mat);
                    if (!sceneThemeMaterials.includes(mat)) sceneThemeMaterials.push(mat);
                  } else if (
                    mName.includes('Gothic_Ashlar') ||
                    mName.includes('Ashlar') ||
                    mName.includes('Vault') ||
                    meshName.includes('Cathedral_Stone')
                  ) {
                    applyCathedralStoneRealismShader(mat, false);
                    if (!cathedralWallMats.includes(mat)) cathedralWallMats.push(mat);
                    if (!sceneThemeMaterials.includes(mat)) sceneThemeMaterials.push(mat);
                  }
                }
                mat.needsUpdate = true;
              }
            });

            // Initialize default Look 1/6 (Original Ashlar & Abbey Flagstone) on Wall/Column Stone and Floor Stone
            setWallStoneLook(0);
            setFloorStoneLook(0);
            scene.add(cathedralRoot);
            if (ambienceMode === 'park') {
              setAmbienceMode('park');
            } else {
              setSceneTheme(activeSceneTheme || 'mentor');
            }

            bumpProgress('Arhitektura katedrale učitana...');
            resolve();
          },
          (err) => {
            console.warn('Cathedral GLB load warning:', err);
            bumpProgress('Katedrala učitana');
            resolve();
          }
        );
      });

      // 2. Load 6 Sculpted & Rigged Chess Piece Models (shared between White & Black with PBR materials)
      for (const type of PIECE_TYPES) {
        await new Promise((resolve) => {
          loadGltfModel(`${type}_white`).then(
            (gltf) => {
              const toRemove = [];
              gltf.scene.traverse((child) => {
                const nm = child.name || '';
                if (nm.includes('Icosphere') || nm.includes('glTF_not_exported')) {
                  child.visible = false;
                  toRemove.push(child);
                }
              });
              for (const rem of toRemove) {
                if (rem.parent) rem.parent.remove(rem);
              }

              const tpl = {
                scene: gltf.scene,
                animations: gltf.animations || []
              };
              pieceTemplates[`${type}_w`] = tpl;
              pieceTemplates[`${type}_b`] = tpl;
              bumpProgress(`Prizvana figura: ${type.toUpperCase()}...`);
              resolve();
            },
            (err) => {
              console.warn(`Piece load warning (${type}):`, err);
              bumpProgress(`Učitano: ${type}`);
              resolve();
            }
          );
        });
      }

      if (
        (desiredPieceSet === 'vitez' ||
          desiredPieceSet === 'srpski' ||
          desiredPieceSet === 'klasicni') &&
        loadBoardFitSetLazy
      ) {
        totalItems += PIECE_TYPES.length * 2;
        const loadedOk = await loadBoardFitSetLazy(desiredPieceSet, bumpProgress);
        activePieceSet = loadedOk ? desiredPieceSet : 'wizard';
      } else {
        activePieceSet = desiredPieceSet;
      }

      initialAssetsLoaded = true;
      document.getElementById('loading-overlay')?.classList.add('hidden');
    }

    // =========================================================================
    // Chess Game State, Complete Move Rules, and AI Engine
    // =========================================================================
    const PROMOTION_TYPES = ['queen', 'rook', 'bishop', 'knight'];
    let boardState = Array.from({ length: 8 }, () => Array(8).fill(null));
    let currentTurn = 'w';
    let selectedSquare = null;
    let validMoves = [];
    let isAnimatingMove = false;
    let gameOver = false;
    let drawReason = null; // null | 'stalemate' | 'fifty-move' | 'repetition'
    let enPassantTarget = null; // { r, c, pawnR, pawnC, color } | null
    let halfMoveClock = 0;
    let positionHistory = [];
    let capturedByWhite = 0;
    let capturedByBlack = 0;
    let is2DModeActive = false;

    // Mode & Player Configuration
    let gameMode = 'single';
    let playerColor = 'w'; // 'w' | 'b'
    let aiAutoPlay = true;
    let analysisMode = false;
    let aiDifficulty = 'casual';
    let aiTimer = null;
    let academyMode = false;
    let academyTutorialMode = false;
    let academyTacticsMode = false;
    let academySavedState = null;
    let gameStartingFen = DEFAULT_START_FEN;
    let matchResultOverride = null;

    // Camera Animation & Telemetry State
    const cameraTelemetry = {
      lastAttackSamples: [],
      attackCount: 0,
      maxStepDelta: 0,
      columnDeflections: 0,
      minColumnClearance: Infinity,
      lastColumnClearance: Infinity
    };
    window.__wizardChessTelemetry = cameraTelemetry;

    let activeCamTransition = null; // { startPos, endPos, startTarget, endTarget, elapsed, duration }

    function flushOrbitControlsDamping() {
      const wasDamping = orbitControls.enableDamping;
      orbitControls.enableDamping = false;
      orbitControls.update();
      enforceCathedralBoundsAndSolidColumns(null, camera.position, orbitControls.target);
      camera.lookAt(orbitControls.target);
      orbitControls.enableDamping = wasDamping;
    }

    function smoothCameraTo(targetPos, targetLookAt, duration = 0.75) {
      flushOrbitControlsDamping();
      const clampedPos = targetPos.clone();
      const clampedLook = targetLookAt.clone();
      enforceCathedralBoundsAndSolidColumns(clampedPos, clampedPos, clampedLook);
      activeCamTransition = {
        startPos: camera.position.clone(),
        endPos: clampedPos,
        startTarget: orbitControls.target.clone(),
        endTarget: clampedLook,
        elapsed: 0,
        duration: Math.max(0.05, duration)
      };
    }

    function setCameraForSide(color, immediate = false) {
      // White sits at +Z looking toward -Z (across the Obsidian Altar down the Cathedral Nave & Rose Window)
      // Black sits at -Z looking toward +Z (across the Obsidian Altar toward the South Narthex Royal Amber Triptych)
      const zSign = color === 'b' ? -1 : 1;
      const desiredPos = new THREE.Vector3(0, 2.22, zSign * 2.72);
      const desiredTarget = new THREE.Vector3(0, 0.85, zSign * -0.15);
      if (immediate) {
        activeCamTransition = null;
        camera.position.copy(desiredPos);
        orbitControls.target.copy(desiredTarget);
        flushOrbitControlsDamping();
      } else {
        smoothCameraTo(desiredPos, desiredTarget, 0.8);
      }
    }

    function addAncientPieceMesh(root, geometry, material, position, scale = null, rotation = null) {
      const mesh = new THREE.Mesh(geometry, material);
      if (position) mesh.position.set(position[0], position[1], position[2]);
      if (scale) mesh.scale.set(scale[0], scale[1], scale[2]);
      if (rotation) mesh.rotation.set(rotation[0], rotation[1], rotation[2]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      root.add(mesh);
      return mesh;
    }

    function createAncientPiece(type, color) {
      const root = new THREE.Group();
      const primary = color === 'w' ? whitePieceMat : blackPieceMat;
      const accent = pieceSetMaterials.bronze;
      const brightAccent = pieceSetMaterials.gold;
      const darkAccent = pieceSetMaterials.darkBronze;
      const lathe = (points, material, position = [0, 0, 0]) =>
        addAncientPieceMesh(
          root,
          new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), 20),
          material,
          position
        );
      const cylinder = (top, bottom, height, material, position, rotation = null, segments = 16) =>
        addAncientPieceMesh(
          root,
          new THREE.CylinderGeometry(top, bottom, height, segments),
          material,
          position,
          null,
          rotation
        );
      const sphere = (material, position, scale) =>
        addAncientPieceMesh(root, new THREE.SphereGeometry(0.5, 16, 12), material, position, scale);
      const box = (material, position, scale, rotation = null) =>
        addAncientPieceMesh(root, new THREE.BoxGeometry(1, 1, 1), material, position, scale, rotation);
      const tube = (points, radius, material, segments = 20) => {
        const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
        return addAncientPieceMesh(root, new THREE.TubeGeometry(curve, segments, radius, 6, false), material, [0, 0, 0]);
      };
      const limb = (start, end, radius, material, endRadius = radius, segments = 12) => {
        const a = new THREE.Vector3(...start);
        const b = new THREE.Vector3(...end);
        const direction = new THREE.Vector3().subVectors(b, a);
        const mesh = cylinder(endRadius, radius, direction.length(), material, a.clone().add(b).multiplyScalar(0.5).toArray(), null, segments);
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
        return mesh;
      };
      const addFace = (y, z, scale = 1) => {
        sphere(stone, [0, y, z], [0.105 * scale, 0.145 * scale, 0.09 * scale]);
        sphere(iron, [-0.043 * scale, y + 0.018 * scale, z + 0.078 * scale], [0.018 * scale, 0.012 * scale, 0.012 * scale]);
        sphere(iron, [0.043 * scale, y + 0.018 * scale, z + 0.078 * scale], [0.018 * scale, 0.012 * scale, 0.012 * scale]);
        sphere(stone, [0, y - 0.012 * scale, z + 0.091 * scale], [0.018 * scale, 0.032 * scale, 0.024 * scale]);
        tube([[-0.06 * scale, y - 0.055 * scale, z + 0.068 * scale], [0, y - 0.07 * scale, z + 0.085 * scale], [0.06 * scale, y - 0.055 * scale, z + 0.068 * scale]], 0.008 * scale, iron, 8);
      };
      const addRobeFolds = (yTop, yBottom, radius, count = 9) => {
        for (let i = 0; i < count; i++) {
          const angle = Math.PI * 2 * i / count;
          const x = Math.sin(angle);
          const z = Math.cos(angle);
          tube([
            [x * radius * 0.72, yTop, z * radius * 0.72],
            [x * radius * 0.9, (yTop + yBottom) * 0.58, z * radius * 0.9],
            [x * radius, yBottom, z * radius]
          ], 0.009, iron, 10);
        }
      };
      const base = () =>
        lathe(
          [[0.08, 0.015], [0.34, 0.015], [0.37, 0.055], [0.34, 0.09], [0.24, 0.12], [0.1, 0.14]],
          accent
        );
      const addShield = (x, y, z) => {
        addAncientPieceMesh(
          root,
          new THREE.CylinderGeometry(0.21, 0.17, 0.07, 8),
          brightAccent,
          [x, y, z],
          [1, 1, 1],
          [Math.PI / 2, 0, 0]
        );
        box(darkAccent, [x, y, z + 0.042], [0.035, 0.29, 0.022]);
      };

      base();
      if (type === 'rook') {
        lathe(
          [[0.1, 0.12], [0.2, 0.15], [0.17, 0.2], [0.12, 0.26], [0.13, 0.31],
            [0.22, 0.35], [0.24, 0.4], [0.2, 0.44], [0.2, 0.91],
            [0.27, 0.96], [0.29, 1.02], [0.23, 1.08], [0.11, 1.12]],
          primary
        );
        lathe([[0.2, 0.42], [0.235, 0.44], [0.235, 0.47], [0.2, 0.49]], brightAccent);
        lathe([[0.22, 0.9], [0.3, 0.94], [0.3, 0.99], [0.24, 1.01]], brightAccent);
        for (let i = 0; i < 8; i++) {
          const angle = (i / 8) * Math.PI * 2;
          cylinder(0.025, 0.025, 0.54, accent, [Math.cos(angle) * 0.205, 0.68, Math.sin(angle) * 0.205], null, 8);
        }
        for (let i = 0; i < 6; i++) {
          const angle = (i / 6) * Math.PI * 2;
          const crenel = box(brightAccent, [Math.cos(angle) * 0.23, 1.12, Math.sin(angle) * 0.23], [0.12, 0.18, 0.12]);
          crenel.rotation.y = -angle;
        }
      } else if (type === 'knight') {
        sphere(primary, [0, 0.51, 0], [0.34, 0.26, 0.54]);
        cylinder(0.13, 0.18, 0.46, primary, [0, 0.31, 0.18], [0.25, 0, 0]);
        sphere(primary, [0.02, 0.71, 0.25], [0.19, 0.33, 0.22]);
        sphere(primary, [0.02, 0.93, 0.3], [0.17, 0.18, 0.2]);
        const muzzle = cylinder(0.085, 0.11, 0.24, primary, [0.02, 0.89, 0.43], [Math.PI / 2, 0, 0]);
        muzzle.scale.set(0.88, 1, 0.88);
        for (const x of [-0.13, 0.13]) {
          for (const z of [-0.28, 0.27]) {
            cylinder(0.055, 0.075, 0.36, darkAccent, [x, 0.26, z], [0, 0, x < 0 ? -0.07 : 0.07]);
            cylinder(0.06, 0.06, 0.07, accent, [x, 0.09, z]);
          }
        }
        sphere(brightAccent, [-0.04, 0.99, 0.33], [0.035, 0.035, 0.035]);
        sphere(brightAccent, [0.04, 0.99, 0.33], [0.035, 0.035, 0.035]);
        cylinder(0.035, 0.035, 0.32, accent, [0, 1.13, 0.02], [0, 0, -0.18]);
        addAncientPieceMesh(root, new THREE.ConeGeometry(0.075, 0.18, 8), brightAccent, [-0.03, 1.32, 0.02]);
        cylinder(0.18, 0.22, 0.12, primary, [0, 0.88, -0.07]);
      } else if (type === 'queen') {
        lathe([[0.1, 0.13], [0.27, 0.18], [0.26, 0.25], [0.2, 0.43], [0.15, 0.67], [0.12, 0.84]], primary);
        lathe([[0.1, 0.17], [0.28, 0.19], [0.27, 0.24], [0.23, 0.27]], brightAccent);
        sphere(primary, [0, 0.94, 0], [0.13, 0.16, 0.13]);
        sphere(accent, [0, 1.08, 0], [0.18, 0.055, 0.18]);
        for (let i = 0; i < 5; i++) {
          const angle = Math.PI * 2 * i / 5;
          cylinder(0.018, 0.018, 0.15, brightAccent, [Math.cos(angle) * 0.12, 1.17, Math.sin(angle) * 0.12]);
          sphere(brightAccent, [Math.cos(angle) * 0.12, 1.25, Math.sin(angle) * 0.12], [0.035, 0.035, 0.035]);
        }
        sphere(brightAccent, [0, 1.28, 0], [0.055, 0.055, 0.055]);
        cylinder(0.025, 0.025, 0.55, accent, [0.29, 0.63, 0], [0, 0, -0.08]);
        sphere(brightAccent, [0.31, 0.96, 0], [0.075, 0.075, 0.075]);
        for (const x of [-0.13, 0.13]) sphere(primary, [x, 0.79, 0], [0.14, 0.075, 0.13]);
      } else if (type === 'king') {
        lathe([[0.09, 0.13], [0.24, 0.17], [0.22, 0.24], [0.16, 0.38], [0.14, 0.63], [0.18, 0.72]], primary);
        lathe([[0.1, 0.18], [0.25, 0.2], [0.23, 0.25], [0.17, 0.28]], brightAccent);
        sphere(primary, [0, 0.83, 0], [0.14, 0.17, 0.14]);
        cylinder(0.17, 0.19, 0.12, accent, [0, 0.97, 0]);
        for (let i = 0; i < 4; i++) {
          const angle = Math.PI * 2 * i / 4;
          addAncientPieceMesh(root, new THREE.ConeGeometry(0.045, 0.15, 6), brightAccent,
            [Math.cos(angle) * 0.12, 1.08, Math.sin(angle) * 0.12]);
        }
        cylinder(0.025, 0.03, 0.73, brightAccent, [0.28, 0.57, 0]);
        sphere(brightAccent, [0.28, 0.98, 0], [0.105, 0.105, 0.105]);
        cylinder(0.1, 0.1, 0.035, accent, [0.28, 0.98, 0], null, 12);
        for (const x of [-0.14, 0.14]) sphere(primary, [x, 0.67, 0], [0.14, 0.08, 0.14]);
      } else if (type === 'bishop') {
        lathe([[0.1, 0.13], [0.23, 0.17], [0.2, 0.25], [0.15, 0.42], [0.14, 0.68], [0.19, 0.75]], primary);
        sphere(primary, [0, 0.88, 0], [0.13, 0.15, 0.13]);
        addAncientPieceMesh(root, new THREE.ConeGeometry(0.13, 0.28, 8), accent, [0, 1.08, 0]);
        cylinder(0.035, 0.035, 0.92, brightAccent, [-0.28, 0.66, 0]);
        addAncientPieceMesh(root, new THREE.ConeGeometry(0.075, 0.19, 8), brightAccent, [-0.28, 1.21, 0]);
        addShield(0.25, 0.51, 0.1);
        lathe([[0.12, 0.17], [0.25, 0.19], [0.23, 0.23], [0.14, 0.25]], brightAccent);
      } else {
        lathe([[0.1, 0.13], [0.23, 0.17], [0.21, 0.23], [0.16, 0.38], [0.13, 0.57]], primary);
        sphere(primary, [0, 0.72, 0], [0.12, 0.14, 0.12]);
        addAncientPieceMesh(root, new THREE.SphereGeometry(0.5, 16, 10), accent, [0, 0.81, 0], [0.16, 0.1, 0.16], [0.25, 0, 0]);
        cylinder(0.025, 0.025, 0.48, brightAccent, [-0.24, 0.46, 0]);
        addAncientPieceMesh(root, new THREE.ConeGeometry(0.08, 0.14, 8), brightAccent, [-0.24, 0.77, 0]);
        addShield(0.24, 0.43, 0.08);
      }

      root.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });
      return root;
    }

    function createDragonPiece(type, color) {
      const root = new THREE.Group();
      const primary = color === 'w' ? whitePieceMat : blackPieceMat;
      const scaleMat = pieceSetMaterials.dragonScale;
      const accentMat = pieceSetMaterials.dragonAccent;
      const darkMat = pieceSetMaterials.dragonDark;
      const goldMat = pieceSetMaterials.dragonGold;
      const lathe = (points, material) =>
        addAncientPieceMesh(
          root,
          new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), 20),
          material,
          [0, 0, 0]
        );
      const sphere = (material, position, scale, rotation = null) =>
        addAncientPieceMesh(root, new THREE.SphereGeometry(0.5, 16, 12), material, position, scale, rotation);
      const cylinder = (top, bottom, height, material, position, rotation = null, segments = 16) =>
        addAncientPieceMesh(root, new THREE.CylinderGeometry(top, bottom, height, segments), material, position, null, rotation);
      const cone = (radius, height, material, position, rotation = null, segments = 12) =>
        addAncientPieceMesh(root, new THREE.ConeGeometry(radius, height, segments), material, position, null, rotation);
      const box = (material, position, scale, rotation = null) =>
        addAncientPieceMesh(root, new THREE.BoxGeometry(1, 1, 1), material, position, scale, rotation);
      const base = () =>
        lathe([[0.08, 0.015], [0.34, 0.015], [0.37, 0.055], [0.33, 0.095], [0.2, 0.13], [0.09, 0.15]], goldMat);
      const addWing = (side, y, z, size = 1) => {
        const wing = new THREE.Shape();
        wing.moveTo(0, 0);
        wing.quadraticCurveTo(side * 0.11, 0.19 * size, side * 0.43 * size, 0.27 * size);
        wing.quadraticCurveTo(side * 0.4 * size, 0.02, side * 0.36 * size, -0.13 * size);
        wing.quadraticCurveTo(side * 0.21 * size, -0.02, side * 0.13 * size, -0.18 * size);
        wing.quadraticCurveTo(side * 0.07, -0.05, 0, 0);
        const mesh = addAncientPieceMesh(
          root,
          new THREE.ShapeGeometry(wing, 8),
          accentMat,
          [0, y, z],
          null,
          [0, side > 0 ? 0.13 : -0.13, 0]
        );
        mesh.material.side = THREE.DoubleSide;
        const ribs = [
          [0.19, 0.08],
          [0.31, 0.15],
          [0.31, -0.07]
        ];
        for (const [dx, dy] of ribs) {
          const rib = cylinder(0.012, 0.018, Math.hypot(dx * size, dy * size), goldMat,
            [side * dx * size / 2, y + dy * size / 2, z - 0.012],
            [0, 0, -Math.atan2(dy, dx) * side], 6);
          rib.scale.z = 1;
        }
      };
      const addHorns = (y, z, width = 0.14) => {
        for (const side of [-1, 1]) {
          cone(0.055, 0.19, goldMat, [side * width, y + 0.1, z - 0.015], [0, 0, side * -0.28]);
        }
      };

      base();
      if (type === 'pawn') {
        sphere(scaleMat, [0, 0.42, 0], [0.25, 0.22, 0.32]);
        const pawnMarkMaterial =
          color === 'w' ? pieceSetMaterials.dragonPawnMarkWhite : pieceSetMaterials.dragonPawnMarkBlack;
        for (const facing of [-1, 1]) {
          addAncientPieceMesh(
            root,
            new THREE.CircleGeometry(0.075, 24),
            pawnMarkMaterial,
            [0, 0.42, facing * 0.17],
            null,
            [0, facing < 0 ? Math.PI : 0, 0]
          );
        }
        sphere(scaleMat, [0, 0.62, 0.12], [0.2, 0.19, 0.2]);
        sphere(primary, [0, 0.64, 0.27], [0.16, 0.105, 0.13]);
        sphere(goldMat, [-0.07, 0.69, 0.35], [0.035, 0.035, 0.035]);
        sphere(goldMat, [0.07, 0.69, 0.35], [0.035, 0.035, 0.035]);
        addHorns(0.72, 0.1, 0.12);
        addWing(-1, 0.5, -0.08, 0.55);
        addWing(1, 0.5, -0.08, 0.55);
        for (let i = 0; i < 3; i++) {
          sphere(accentMat, [0, 0.34 - i * 0.08, -0.26 - i * 0.085], [0.09 - i * 0.014, 0.075 - i * 0.01, 0.11]);
        }
        cone(0.04, 0.16, goldMat, [0, 0.19, -0.48], [Math.PI / 2, 0, 0]);
      } else if (type === 'rook') {
        lathe([[0.1, 0.13], [0.22, 0.16], [0.2, 0.23], [0.16, 0.3], [0.22, 0.36], [0.24, 0.43],
          [0.21, 0.49], [0.21, 0.91], [0.27, 0.97], [0.29, 1.03], [0.24, 1.09], [0.1, 1.12]], primary);
        lathe([[0.21, 0.4], [0.25, 0.43], [0.25, 0.47], [0.21, 0.5]], goldMat);
        lathe([[0.21, 0.88], [0.29, 0.92], [0.3, 0.97], [0.25, 1.0]], goldMat);
        for (let i = 0; i < 8; i++) {
          const angle = i * Math.PI / 4;
          cylinder(0.025, 0.025, 0.49, scaleMat, [Math.cos(angle) * 0.205, 0.68, Math.sin(angle) * 0.205], null, 8);
        }
        for (let i = 0; i < 6; i++) {
          const angle = i * Math.PI / 3;
          const crenel = box(goldMat, [Math.cos(angle) * 0.23, 1.13, Math.sin(angle) * 0.23], [0.12, 0.16, 0.12]);
          crenel.rotation.y = -angle;
        }
        for (const side of [-1, 1]) {
          sphere(scaleMat, [side * 0.12, 0.83, 0.14], [0.09, 0.055, 0.13]);
          cone(0.065, 0.18, goldMat, [side * 0.13, 0.89, 0.2], [0, 0, side * -0.35]);
        }
      } else if (type === 'knight') {
        sphere(darkMat, [0, 0.48, -0.02], [0.23, 0.24, 0.36]);
        sphere(darkMat, [0, 0.69, 0.22], [0.16, 0.29, 0.2]);
        sphere(darkMat, [0, 0.91, 0.26], [0.15, 0.16, 0.17]);
        sphere(primary, [0, 0.88, 0.38], [0.13, 0.085, 0.14]);
        const legMat = color === 'w' ? primary : darkMat;
        for (const side of [-1, 1]) {
          cylinder(0.05, 0.07, 0.32, legMat, [side * 0.15, 0.24, -0.1], [0, 0, side * -0.08]);
          cylinder(0.05, 0.07, 0.3, legMat, [side * 0.15, 0.24, 0.17], [0, 0, side * -0.08]);
          sphere(goldMat, [side * 0.065, 0.95, 0.36], [0.025, 0.025, 0.025]);
          addWing(side, 0.66, -0.12, 0.63);
        }
        addHorns(0.99, 0.18, 0.11);
        cylinder(0.025, 0.035, 0.62, goldMat, [0.27, 0.53, 0.04], [0, 0, -0.08]);
        cone(0.065, 0.18, goldMat, [0.29, 0.92, 0.04]);
        cylinder(0.16, 0.19, 0.08, scaleMat, [0, 0.78, -0.02]);
      } else if (type === 'bishop') {
        lathe([[0.1, 0.14], [0.23, 0.18], [0.21, 0.25], [0.16, 0.43], [0.14, 0.67], [0.2, 0.76]], primary);
        sphere(darkMat, [0, 0.86, 0], [0.16, 0.17, 0.16]);
        cone(0.15, 0.25, scaleMat, [0, 1.02, 0]);
        addHorns(1.09, -0.02, 0.13);
        addWing(-1, 0.65, -0.12, 0.58);
        addWing(1, 0.65, -0.12, 0.58);
        cylinder(0.026, 0.03, 0.9, goldMat, [-0.3, 0.63, 0]);
        sphere(goldMat, [-0.3, 1.12, 0], [0.08, 0.08, 0.08]);
        for (const side of [-1, 1]) sphere(scaleMat, [side * 0.19, 0.48, 0.12], [0.08, 0.2, 0.08]);
      } else if (type === 'queen') {
        lathe([[0.1, 0.14], [0.25, 0.18], [0.23, 0.26], [0.17, 0.46], [0.14, 0.73], [0.2, 0.81]], primary);
        sphere(scaleMat, [0, 0.9, 0], [0.15, 0.16, 0.15]);
        sphere(primary, [0, 1.03, 0.02], [0.1, 0.12, 0.1]);
        for (const side of [-1, 1]) {
          addWing(side, 0.85, -0.14, 0.92);
          cone(0.055, 0.2, goldMat, [side * 0.11, 1.12, -0.01], [0, 0, side * -0.25]);
          sphere(scaleMat, [side * 0.14, 0.64, 0.03], [0.13, 0.07, 0.14]);
        }
        cylinder(0.025, 0.03, 0.52, goldMat, [0.28, 0.65, 0]);
        sphere(goldMat, [0.28, 0.95, 0], [0.1, 0.1, 0.1]);
        for (let i = 0; i < 5; i++) {
          const angle = i * Math.PI * 2 / 5;
          cone(0.035, 0.14, goldMat, [Math.cos(angle) * 0.13, 1.22, Math.sin(angle) * 0.13]);
        }
      } else {
        lathe([[0.1, 0.14], [0.26, 0.18], [0.23, 0.26], [0.18, 0.45], [0.15, 0.7], [0.21, 0.79]], primary);
        sphere(darkMat, [0, 0.87, 0], [0.18, 0.18, 0.17]);
        sphere(primary, [0, 0.94, 0.08], [0.14, 0.11, 0.14]);
        addHorns(0.96, -0.03, 0.17);
        addWing(-1, 0.82, -0.18, 0.82);
        addWing(1, 0.82, -0.18, 0.82);
        cylinder(0.16, 0.19, 0.1, goldMat, [0, 1.02, 0]);
        cone(0.055, 0.18, goldMat, [0, 1.15, 0]);
        cylinder(0.028, 0.035, 0.76, goldMat, [0.29, 0.58, 0], [0, 0, -0.08]);
        cone(0.065, 0.22, goldMat, [0.33, 1.0, 0]);
        box(scaleMat, [-0.16, 0.68, 0.1], [0.23, 0.3, 0.06], [0, 0, 0.12]);
      }

      root.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });
      return root;
    }

    function createMedievalPiece(type, color) {
      const root = new THREE.Group();
      const stone = color === 'w' ? pieceSetMaterials.medievalWhiteStone : pieceSetMaterials.medievalBlackStone;
      const iron = color === 'w' ? pieceSetMaterials.medievalIron : pieceSetMaterials.medievalBlackIron;
      const leather = pieceSetMaterials.medievalLeather;
      const skin = color === 'w' ? pieceSetMaterials.medievalSkin : stone;
      const gold = goldTrimMat;
      const lathe = (points, material = stone) =>
        addAncientPieceMesh(
          root,
          new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), 48),
          material,
          [0, 0, 0]
        );
      const sphere = (material, position, scale, rotation = null) =>
        addAncientPieceMesh(root, new THREE.SphereGeometry(0.5, 32, 24), material, position, scale, rotation);
      const cylinder = (top, bottom, height, material, position, rotation = null, segments = 16) =>
        addAncientPieceMesh(root, new THREE.CylinderGeometry(top, bottom, height, segments), material, position, null, rotation);
      const cone = (radius, height, material, position, rotation = null, segments = 12) =>
        addAncientPieceMesh(root, new THREE.ConeGeometry(radius, height, segments), material, position, null, rotation);
      const box = (material, position, scale, rotation = null) =>
        addAncientPieceMesh(root, new THREE.BoxGeometry(1, 1, 1), material, position, scale, rotation);
      const tube = (points, radius, material, segments = 20) => {
        const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
        return addAncientPieceMesh(root, new THREE.TubeGeometry(curve, segments, radius, 6, false), material, [0, 0, 0]);
      };
      const limb = (start, end, radius, material, endRadius = radius) => {
        const a = new THREE.Vector3(...start);
        const b = new THREE.Vector3(...end);
        const direction = new THREE.Vector3().subVectors(b, a);
        const mesh = cylinder(endRadius, radius, direction.length(), material, a.clone().add(b).multiplyScalar(0.5).toArray());
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
        return mesh;
      };
      const addFace = (y, z, scale = 1) => {
        sphere(skin, [0, y, z], [0.105 * scale, 0.145 * scale, 0.09 * scale]);
        sphere(iron, [-0.043 * scale, y + 0.018 * scale, z + 0.078 * scale], [0.018 * scale, 0.012 * scale, 0.012 * scale]);
        sphere(iron, [0.043 * scale, y + 0.018 * scale, z + 0.078 * scale], [0.018 * scale, 0.012 * scale, 0.012 * scale]);
        sphere(skin, [0, y - 0.012 * scale, z + 0.091 * scale], [0.018 * scale, 0.032 * scale, 0.024 * scale]);
        tube([[-0.06 * scale, y - 0.055 * scale, z + 0.068 * scale], [0, y - 0.07 * scale, z + 0.085 * scale], [0.06 * scale, y - 0.055 * scale, z + 0.068 * scale]], 0.008 * scale, iron, 8);
      };
      const addRobeFolds = (yTop, yBottom, radius, count = 9) => {
        for (let i = 0; i < count; i++) {
          const angle = Math.PI * 2 * i / count;
          const x = Math.sin(angle);
          const z = Math.cos(angle);
          tube([
            [x * radius * 0.72, yTop, z * radius * 0.72],
            [x * radius * 0.9, (yTop + yBottom) * 0.58, z * radius * 0.9],
            [x * radius, yBottom, z * radius]
          ], 0.009, iron, 10);
        }
      };

      lathe([[0.08, 0.015], [0.34, 0.015], [0.37, 0.055], [0.33, 0.1], [0.2, 0.14], [0.09, 0.16]], stone);
      lathe([[0.28, 0.055], [0.35, 0.07], [0.35, 0.105], [0.28, 0.12]], iron);

      if (type === 'rook') {
        lathe([[0.12, 0.13], [0.23, 0.18], [0.2, 0.25], [0.17, 0.32], [0.21, 0.38],
          [0.22, 0.43], [0.18, 0.47], [0.18, 0.98], [0.28, 1.03], [0.3, 1.1],
          [0.26, 1.15], [0.1, 1.17]], stone);
        lathe([[0.19, 0.44], [0.23, 0.46], [0.23, 0.5], [0.18, 0.52]], iron);
        lathe([[0.22, 0.98], [0.3, 1.02], [0.31, 1.08], [0.26, 1.11]], gold);
        for (let turn = 0; turn < 3; turn++) {
          const points = [];
          for (let step = 0; step <= 28; step++) {
            const t = step / 28;
            const angle = turn * Math.PI * 2 + t * Math.PI * 2;
            points.push([Math.cos(angle) * 0.185, 0.52 + t * 0.41, Math.sin(angle) * 0.185]);
          }
          tube(points, 0.012, iron, 36);
        }
        for (let i = 0; i < 8; i++) {
          const angle = i * Math.PI / 4;
          box(stone, [Math.cos(angle) * 0.22, 1.19, Math.sin(angle) * 0.22], [0.12, 0.16, 0.12]);
        }
        box(leather, [0, 0.72, 0.184], [0.12, 0.27, 0.025]);
        box(iron, [0, 0.73, 0.205], [0.075, 0.21, 0.018]);
        for (const y of [0.66, 0.73, 0.8]) sphere(gold, [0, y, 0.22], [0.018, 0.018, 0.012]);
        const windowArch = [];
        for (let i = 0; i <= 12; i++) {
          const angle = Math.PI * i / 12;
          windowArch.push([Math.cos(angle) * 0.055, 0.88 + Math.sin(angle) * 0.07, 0.2]);
        }
        tube(windowArch, 0.009, gold, 16);
      } else if (type === 'knight') {
        sphere(leather, [0, 0.52, -0.05], [0.25, 0.24, 0.39]);
        sphere(stone, [0, 0.7, 0.2], [0.14, 0.23, 0.19], [-0.42, 0, 0]);
        sphere(stone, [0, 0.83, 0.34], [0.13, 0.15, 0.18]);
        sphere(stone, [0, 0.79, 0.47], [0.095, 0.075, 0.14]);
        sphere(iron, [0, 0.9, 0.37], [0.14, 0.1, 0.12]);
        for (let i = -2; i <= 2; i++) {
          tube([[i * 0.035, 0.93, 0.4], [i * 0.045, 1.02 - Math.abs(i) * 0.012, 0.35], [i * 0.05, 0.95, 0.3]], 0.014, iron, 10);
        }
        for (const x of [-0.15, 0.15]) {
          limb([x, 0.39, -0.05], [x * 1.12, 0.23, -0.2], 0.065, stone, 0.045);
          limb([x * 1.12, 0.23, -0.2], [x * 1.15, 0.16, -0.33], 0.04, iron, 0.035);
          limb([x * 0.9, 0.4, 0.05], [x * 0.8, 0.22, 0.22], 0.06, stone, 0.045);
          limb([x * 0.8, 0.22, 0.22], [x * 0.82, 0.16, 0.34], 0.04, iron, 0.035);
        }
        for (const side of [-1, 1]) {
          sphere(iron, [side * 0.14, 0.51, 0.04], [0.055, 0.065, 0.29]);
          sphere(gold, [side * 0.14, 0.51, 0.26], [0.018, 0.018, 0.018]);
        }
        tube([[0, 0.58, -0.38], [0, 0.49, -0.5], [0.02, 0.39, -0.53]], 0.035, leather, 12);
        sphere(iron, [0, 0.99, -0.05], [0.13, 0.2, 0.14]);
        sphere(stone, [0, 1.12, -0.03], [0.12, 0.13, 0.12]);
        cylinder(0.13, 0.13, 0.045, gold, [0, 1.19, -0.03]);
        cone(0.105, 0.17, iron, [0, 1.29, -0.03]);
        limb([-0.1, 1.15, -0.03], [-0.1, 1.31, -0.03], 0.015, gold);
        box(stone, [0.2, 0.82, 0.08], [0.07, 0.3, 0.23], [0, 0, -0.1]);
        for (let i = 0; i < 3; i++) sphere(gold, [0.2, 0.9 - i * 0.07, 0.2], [0.018, 0.018, 0.012]);
        limb([-0.2, 0.7, 0.04], [-0.24, 0.61, 0.18], 0.035, iron, 0.025);
        limb([0.2, 0.7, 0.04], [0.2, 0.59, 0.2], 0.035, iron, 0.025);
        limb([0.2, 0.59, 0.2], [0.04, 0.73, 0.03], 0.026, iron, 0.02);
        cylinder(0.014, 0.02, 0.65, iron, [-0.24, 0.98, 0.15], [0, 0, -0.04]);
        cone(0.045, 0.16, iron, [-0.24, 1.39, 0.15]);
      } else if (type === 'pawn') {
        lathe([[0.11, 0.15], [0.23, 0.2], [0.2, 0.28], [0.16, 0.38], [0.12, 0.59]], stone);
        limb([-0.075, 0.43, 0], [-0.085, 0.19, 0.02], 0.055, iron, 0.04);
        limb([0.075, 0.43, 0], [0.085, 0.19, 0.02], 0.055, iron, 0.04);
        for (const x of [-0.085, 0.085]) {
          sphere(leather, [x, 0.14, 0.08], [0.065, 0.045, 0.12]);
          cylinder(0.062, 0.066, 0.035, gold, [x, 0.14, 0.08]);
        }
        sphere(leather, [0, 0.58, 0], [0.14, 0.17, 0.1]);
        lathe([[0.1, 0.39], [0.18, 0.44], [0.17, 0.52], [0.13, 0.66], [0.12, 0.72]], iron);
        box(stone, [0, 0.56, 0.096], [0.18, 0.16, 0.025]);
        for (const side of [-1, 1]) {
          sphere(iron, [side * 0.14, 0.59, 0], [0.055, 0.065, 0.07]);
          limb([side * 0.14, 0.6, 0], [side * 0.18, 0.44, 0.06], 0.045, stone, 0.035);
          limb([side * 0.18, 0.44, 0.06], [side * 0.14, 0.36, 0.14], 0.032, iron, 0.025);
          sphere(iron, [side * 0.14, 0.36, 0.14], [0.04, 0.04, 0.04]);
        }
        addFace(0.78, 0.02, 0.78);
        sphere(iron, [0, 0.81, -0.015], [0.135, 0.12, 0.14]);
        cylinder(0.14, 0.15, 0.035, gold, [0, 0.84, 0]);
        cone(0.145, 0.19, iron, [0, 0.94, 0]);
        box(stone, [0.19, 0.54, 0.13], [0.085, 0.25, 0.22], [0, 0, -0.12]);
        cylinder(0.018, 0.023, 0.76, iron, [-0.25, 0.53, 0.04], [0, 0, -0.035]);
        cone(0.045, 0.14, iron, [-0.25, 0.98, 0.04]);
        for (let i = 0; i < 3; i++) sphere(gold, [0.19, 0.62 - i * 0.07, 0.25], [0.018, 0.018, 0.012]);
        tube([[-0.06, 0.4, 0.1], [0, 0.35, 0.15], [0.06, 0.4, 0.1]], 0.012, gold, 8);
      } else if (type === 'bishop') {
        lathe([[0.1, 0.15], [0.24, 0.19], [0.21, 0.28], [0.17, 0.43], [0.14, 0.75]], stone);
        lathe([[0.15, 0.43], [0.18, 0.46], [0.17, 0.5]], gold);
        addRobeFolds(0.7, 0.18, 0.19, 11);
        sphere(stone, [0, 0.85, 0], [0.14, 0.14, 0.13]);
        addFace(0.88, 0.07, 0.78);
        lathe([[0.11, 0.92], [0.15, 0.98], [0.14, 1.02], [0.19, 1.25], [0.15, 1.3], [0.06, 1.32]], iron);
        tube([[-0.15, 1.0, 0.02], [0, 1.31, 0.02], [0.15, 1.0, 0.02]], 0.012, gold, 18);
        box(gold, [0, 1.12, 0.15], [0.035, 0.17, 0.025]);
        box(gold, [0, 1.14, 0.16], [0.12, 0.03, 0.025]);
        cylinder(0.025, 0.03, 0.9, iron, [-0.27, 0.62, 0], [0, 0, -0.04]);
        tube([[-0.27, 1.08, 0], [-0.2, 1.2, 0], [-0.12, 1.17, 0]], 0.018, gold, 12);
        sphere(gold, [-0.12, 1.17, 0], [0.035, 0.035, 0.035]);
        limb([0.13, 0.7, 0], [0.18, 0.55, 0.16], 0.035, stone, 0.03);
        sphere(stone, [0.18, 0.54, 0.16], [0.045, 0.05, 0.04]);
        box(iron, [0.2, 0.47, 0.2], [0.15, 0.2, 0.045], [0, 0, 0.12]);
      } else if (type === 'queen') {
        lathe([[0.1, 0.15], [0.26, 0.19], [0.24, 0.27], [0.2, 0.44], [0.15, 0.76], [0.12, 0.87]], stone);
        lathe([[0.1, 0.18], [0.27, 0.2], [0.26, 0.25]], gold);
        addRobeFolds(0.82, 0.2, 0.24, 13);
        sphere(iron, [0, 0.93, -0.04], [0.16, 0.23, 0.11]);
        sphere(stone, [0, 0.99, 0.03], [0.115, 0.15, 0.095]);
        addFace(1.0, 0.08, 0.82);
        tube([[-0.12, 1.05, -0.03], [-0.15, 0.77, -0.02], [-0.12, 0.59, 0.02]], 0.025, iron, 16);
        tube([[0.12, 1.05, -0.03], [0.15, 0.77, -0.02], [0.12, 0.59, 0.02]], 0.025, iron, 16);
        cylinder(0.13, 0.15, 0.055, gold, [0, 1.13, 0]);
        for (let i = 0; i < 8; i++) {
          const angle = i * Math.PI / 4;
          cone(0.027, 0.12, gold, [Math.cos(angle) * 0.14, 1.22, Math.sin(angle) * 0.14]);
          sphere(iron, [Math.cos(angle) * 0.14, 1.2, Math.sin(angle) * 0.14], [0.014, 0.022, 0.014]);
        }
        sphere(gold, [0, 1.28, 0], [0.04, 0.05, 0.04]);
        limb([-0.11, 0.7, 0.04], [-0.08, 0.59, 0.13], 0.035, stone, 0.03);
        limb([0.11, 0.7, 0.04], [0.08, 0.59, 0.13], 0.035, stone, 0.03);
        sphere(stone, [0, 0.56, 0.16], [0.09, 0.07, 0.07]);
        for (let i = 0; i < 5; i++) {
          sphere(gold, [Math.cos(i * Math.PI * 2 / 5) * 0.19, 0.9, Math.sin(i * Math.PI * 2 / 5) * 0.19], [0.025, 0.025, 0.025]);
        }
      } else {
        lathe([[0.1, 0.15], [0.25, 0.2], [0.23, 0.28], [0.19, 0.44], [0.15, 0.76], [0.12, 0.86]], stone);
        lathe([[0.14, 0.42], [0.19, 0.45], [0.18, 0.49]], gold);
        addRobeFolds(0.77, 0.18, 0.23, 12);
        sphere(iron, [0, 0.91, -0.03], [0.16, 0.2, 0.12]);
        sphere(stone, [0, 0.94, 0.04], [0.12, 0.16, 0.1]);
        addFace(0.95, 0.1, 0.86);
        sphere(stone, [0, 0.8, 0.04], [0.11, 0.06, 0.12]);
        sphere(leather, [0, 0.79, 0.105], [0.085, 0.12, 0.055]);
        for (const side of [-1, 1]) {
          tube([[side * 0.04, 0.92, 0.14], [side * 0.06, 0.88, 0.17], [side * 0.08, 0.84, 0.15]], 0.009, iron, 10);
        }
        for (let i = -2; i <= 2; i++) {
          tube([[i * 0.035, 0.88, 0.12], [i * 0.045, 0.76, 0.13], [i * 0.055, 0.62, 0.1]], 0.018, stone, 10);
        }
        cylinder(0.14, 0.16, 0.055, gold, [0, 1.07, 0]);
        for (let i = 0; i < 7; i++) {
          const angle = i * Math.PI * 2 / 7;
          cone(0.035, 0.14, gold, [Math.cos(angle) * 0.13, 1.17, Math.sin(angle) * 0.13]);
        }
        limb([-0.12, 0.72, 0], [-0.19, 0.56, 0.12], 0.04, stone, 0.032);
        limb([0.12, 0.72, 0], [0.18, 0.58, 0.08], 0.04, stone, 0.032);
        limb([0.18, 0.58, 0.08], [0.28, 0.68, 0.02], 0.03, stone, 0.025);
        cylinder(0.022, 0.028, 0.72, iron, [0.29, 0.77, 0], [0, 0, -0.08]);
        sphere(gold, [0.29, 1.15, 0], [0.05, 0.05, 0.05]);
        cylinder(0.13, 0.15, 0.045, iron, [0.19, 0.54, 0.16], [Math.PI / 2, 0, 0], 8);
        box(gold, [0.19, 0.54, 0.185], [0.025, 0.16, 0.02]);
        box(gold, [0.19, 0.54, 0.185], [0.12, 0.025, 0.02]);
      }

      root.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });
      return root;
    }

    function instantiatePiece(type, color, r, c) {
      const isBoardFitModelSet = activePieceSet === 'vitez' || activePieceSet === 'srpski' || activePieceSet === 'klasicni';
      const boardFitTemplates = activePieceSet === 'vitez'
        ? vitezPieceTemplates
        : activePieceSet === 'srpski'
          ? srpskiPieceTemplates
          : klasicniPieceTemplates;
      const tpl = isBoardFitModelSet
        ? boardFitTemplates[`${type}_${color}`]
        : pieceTemplates[`${type}_${color}`];
      let root;
      let mixer = null;
      const actions = {};

      if (activePieceSet === 'ancient') {
        root = createAncientPiece(type, color);
      } else if (activePieceSet === 'dragon') {
        root = createDragonPiece(type, color);
      } else if (activePieceSet === 'medieval') {
        root = createMedievalPiece(type, color);
      } else if (tpl && tpl.scene) {
        if (isBoardFitModelSet) {
          const model = SkeletonUtils.clone(tpl.scene);
          const modelBounds = new THREE.Box3().setFromObject(model);
          const modelSize = modelBounds.getSize(new THREE.Vector3());
          const modelScale = BOARD_FIT_PIECE_HEIGHTS[type] / modelSize.y;
          root = new THREE.Group();
          model.scale.setScalar(modelScale);
          model.position.set(
            -((modelBounds.min.x + modelBounds.max.x) / 2) * modelScale,
            -modelBounds.min.y * modelScale,
            -((modelBounds.min.z + modelBounds.max.z) / 2) * modelScale
          );
          root.add(model);
          root.traverse((child) => {
            if (child.isMesh) {
              child.castShadow = true;
              child.receiveShadow = true;
            }
          });
        } else {
          root = SkeletonUtils.clone(tpl.scene);
          const primaryMat = color === 'w' ? whitePieceMat : blackPieceMat;
          root.traverse((child) => {
            const nm = child.name || '';
            if (nm.includes('Icosphere') || nm.includes('glTF_not_exported')) {
              child.visible = false;
              return;
            }
            if (child.isMesh) {
              const mName = child.material?.name || '';
              if (mName.includes('Gold') || mName.includes('Trim') || mName.includes('Bronze') || mName.includes('Glow')) {
                child.material = goldTrimMat;
              } else if (mName.includes('Steel')) {
                child.material = forgedSteelMat;
              } else {
                child.material = primaryMat;
              }
              child.castShadow = true;
              child.receiveShadow = true;
            }
          });
        }
        mixer = new THREE.AnimationMixer(root);
        for (const clip of tpl.animations) {
          actions[clip.name] = mixer.clipAction(clip);
        }
        activeMixers.push(mixer);
      } else {
        root = new THREE.Mesh(
          new THREE.CylinderGeometry(0.1, 0.14, 0.42, 16),
          color === 'w' ? whitePieceMat : blackPieceMat
        );
      }

      const worldPos = boardToWorld(r, c);
      root.position.copy(worldPos);
      root.scale.setScalar(isBoardFitModelSet ? 1 : BOARD_SQ_SIZE);
      // White (at +Z, r=6,7) faces -Z (Math.PI); Black (at -Z, r=0,1) faces +Z (0)
      root.rotation.y = color === 'w' ? Math.PI : 0;
      scene.add(root);

      const pieceObj = {
        type,
        color,
        r,
        c,
        mesh: root,
        mixer,
        actions,
        currentAction: null,
        hasMoved: false
      };

      root.traverse((child) => {
        child.userData.piece = pieceObj;
      });

      playPieceClip(pieceObj, 'Idle', true, 0);
      return pieceObj;
    }

    // Exact per-piece Attack keyframe synchronization (24 fps Blender clips, zero overhead suspension freeze):
    // - All 6 pieces wind up smoothly through Frame 8..10 (0.29s..0.38s), launch their weapon strike at Frame 9..10 (0.35s..0.38s),
    //   make physical weapon contact at Frame 15 (0.58s..0.60s), and drive through the opponent at Frame 19.5..20 (0.76s..0.79s) before shatter burst!
    const ATTACK_SYNC_PROFILES = {
      pawn:   { timeScale: 1.15, swingStartClip: 0.36, contactClip: 0.60, blowClip: 0.78, maxLunge: 0.095 },
      king:   { timeScale: 1.10, swingStartClip: 0.34, contactClip: 0.56, blowClip: 0.75, maxLunge: 0.080 },
      queen:  { timeScale: 1.08, swingStartClip: 0.35, contactClip: 0.58, blowClip: 0.77, maxLunge: 0.065 },
      rook:   { timeScale: 1.06, swingStartClip: 0.35, contactClip: 0.58, blowClip: 0.77, maxLunge: 0.055 },
      knight: { timeScale: 1.08, swingStartClip: 0.35, contactClip: 0.58, blowClip: 0.77, maxLunge: 0.060 },
      bishop: { timeScale: 1.08, swingStartClip: 0.35, contactClip: 0.58, blowClip: 0.77, maxLunge: 0.065 }
    };

    function playPieceClip(piece, clipKeyword, loop = true, fadeSeconds = 0.18) {
      if (!piece || !piece.actions) return;
      const lowerKw = clipKeyword.toLowerCase();
      const key = Object.keys(piece.actions).find((k) =>
        k.toLowerCase().includes(lowerKw)
      );
      if (!key) return;
      const nextAction = piece.actions[key];
      const isIdle = lowerKw.includes('idle');
      const isAttack = lowerKw.includes('attack');
      if (piece.currentAction && piece.currentAction !== nextAction) {
        piece.currentAction.fadeOut(fadeSeconds);
      }
      nextAction.reset();
      nextAction.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
      nextAction.clampWhenFinished = !loop;
      if (isAttack) {
        const prof = ATTACK_SYNC_PROFILES[piece.type] || ATTACK_SYNC_PROFILES.queen;
        nextAction.timeScale = prof.timeScale;
      } else {
        // Deliberate, weighty stone stride and idle breathing (another 10% slower than 0.90)
        nextAction.timeScale = 0.81;
      }
      if (isIdle && (!fadeSeconds || fadeSeconds <= 0.01)) {
        // Stagger initial idle phase per board square so the 32 pieces breathe organically out of lockstep
        nextAction.time = ((piece.r * 5 + piece.c * 3) % 16) * 0.11;
      }
      nextAction.fadeIn(fadeSeconds).play();
      piece.currentAction = nextAction;
      if (piece.mixer) {
        piece.mixer.update(0.016);
      }
      renderer.shadowMap.needsUpdate = true;
    }

    function disposePieceResources(piece, pieceSetId = activePieceSet) {
      if (!piece) return;
      if (piece.actions) {
        for (const action of Object.values(piece.actions)) action.stop();
      }
      if (piece.mixer) {
        const mixerIndex = activeMixers.indexOf(piece.mixer);
        if (mixerIndex >= 0) activeMixers.splice(mixerIndex, 1);
      }
      if (piece.mesh) {
        scene.remove(piece.mesh);
        if (pieceSetId === 'ancient' || pieceSetId === 'dragon' || pieceSetId === 'medieval') {
          piece.mesh.traverse((child) => {
            if (child.isMesh) child.geometry.dispose();
          });
        }
      }
    }

    function clearAllPieces() {
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          if (boardState[r][c]) {
            disposePieceResources(boardState[r][c], activePieceSet);
          }
          boardState[r][c] = null;
        }
      }
      activeMixers.length = 0;
    }

    let moveHistory = [];
    let activeDuelSavedCam = null;
    let checkmateState = {
      active: false,
      bannerVisible: false,
      defeatedColor: null,
      winnerColor: null,
      kingFallAngleDeg: 0,
      phase: 'none'
    };

    function computePositionKey() {
      const rows = [];
      for (let r = 0; r < 8; r++) {
        let rowStr = '';
        for (let c = 0; c < 8; c++) {
          const p = boardState[r][c];
          rowStr += p ? `${p.color}${p.type[0] === 'k' && p.type === 'knight' ? 'n' : p.type[0]}` : '..';
        }
        rows.push(rowStr);
      }
      const castlingRights = [
        boardState[7][4]?.type === 'king' && !boardState[7][4].hasMoved && boardState[7][7]?.type === 'rook' && !boardState[7][7].hasMoved ? 'K' : '',
        boardState[7][4]?.type === 'king' && !boardState[7][4].hasMoved && boardState[7][0]?.type === 'rook' && !boardState[7][0].hasMoved ? 'Q' : '',
        boardState[0][4]?.type === 'king' && !boardState[0][4].hasMoved && boardState[0][7]?.type === 'rook' && !boardState[0][7].hasMoved ? 'k' : '',
        boardState[0][4]?.type === 'king' && !boardState[0][4].hasMoved && boardState[0][0]?.type === 'rook' && !boardState[0][0].hasMoved ? 'q' : ''
      ].join('') || '-';
      const epKey = enPassantTarget ? `${enPassantTarget.r},${enPassantTarget.c}` : '-';
      return `${rows.join('/')}|${currentTurn}|${castlingRights}|${epKey}`;
    }

    function clearCheckmateSequence() {
      checkmateState.active = false;
      checkmateState.bannerVisible = false;
      checkmateState.defeatedColor = null;
      checkmateState.winnerColor = null;
      checkmateState.kingFallAngleDeg = 0;
      checkmateState.phase = 'none';
      const overlay = document.getElementById('checkmate-overlay');
      if (overlay) {
        overlay.classList.remove('visible');
      }
    }

    function captureBoardSnapshot() {
      return {
        currentTurn,
        gameOver,
        drawReason,
        enPassantTarget: enPassantTarget ? { ...enPassantTarget } : null,
        halfMoveClock,
        positionHistory: positionHistory.slice(),
        capturedByWhite,
        capturedByBlack,
        cells: boardState.map((row) =>
          row.map((p) => (p ? { type: p.type, color: p.color, hasMoved: Boolean(p.hasMoved) } : null))
        )
      };
    }

    function restoreBoardSnapshot(snap) {
      if (!snap) return false;
      if (aiTimer) {
        clearTimeout(aiTimer);
        aiTimer = null;
      }
      activeMoveTweens.length = 0;
      clearCheckmateSequence();
      for (const d of shatterDebris) {
        if (d.mesh) scene.remove(d.mesh);
      }
      shatterDebris.length = 0;
      impactFlashLight.intensity = 0;
      impactFlashLight.visible = false;
      if (activeDuelSavedCam) {
        camera.position.copy(activeDuelSavedCam.pos);
        orbitControls.target.copy(activeDuelSavedCam.target);
        activeDuelSavedCam = null;
      }
      orbitControls.enabled = true;
      orbitControls.update();

      clearAllPieces();
      clearSquareHighlights();
      selectedSquare = null;
      validMoves = [];
      isAnimatingMove = false;
      currentTurn = snap.currentTurn;
      gameOver = snap.gameOver;
      drawReason = snap.drawReason || null;
      enPassantTarget = snap.enPassantTarget ? { ...snap.enPassantTarget } : null;
      halfMoveClock = typeof snap.halfMoveClock === 'number' ? snap.halfMoveClock : 0;
      positionHistory = Array.isArray(snap.positionHistory) ? snap.positionHistory.slice() : [];
      capturedByWhite = snap.capturedByWhite;
      capturedByBlack = snap.capturedByBlack;

      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const cell = snap.cells[r][c];
          if (cell) {
            const inst = instantiatePiece(cell.type, cell.color, r, c);
            inst.hasMoved = Boolean(cell.hasMoved);
            boardState[r][c] = inst;
          }
        }
      }

      renderer.shadowMap.needsUpdate = true;
      updateTurnUI();
      return true;
    }

    function isValidAcademyPosition(pieces, turn) {
      if (!Array.isArray(pieces) || (turn !== 'w' && turn !== 'b')) return false;
      const occupied = new Set();
      const kingCounts = { w: 0, b: 0 };
      const pieceTypes = new Set(['pawn', 'rook', 'knight', 'bishop', 'queen', 'king']);
      for (const piece of pieces) {
        if (
          !piece ||
          !pieceTypes.has(piece.type) ||
          (piece.color !== 'w' && piece.color !== 'b') ||
          !Number.isInteger(piece.r) ||
          !Number.isInteger(piece.c) ||
          piece.r < 0 ||
          piece.r > 7 ||
          piece.c < 0 ||
          piece.c > 7
        ) {
          return false;
        }
        const square = `${piece.r},${piece.c}`;
        if (occupied.has(square)) return false;
        occupied.add(square);
        if (piece.type === 'king') kingCounts[piece.color]++;
      }
      return kingCounts.w === 1 && kingCounts.b === 1;
    }

    function setAcademyPosition(pieces, turn) {
      if (!academyMode || !isValidAcademyPosition(pieces, turn)) {
        console.warn('Cannot load academy position: invalid pieces or turn.');
        return false;
      }
      academyTutorialMode = false;
      academyTacticsMode = false;
      aiSearchEpoch += 1;
      isSearchingAIMove = false;
      stockfishService.cancelPending();
      if (aiTimer) {
        clearTimeout(aiTimer);
        aiTimer = null;
      }
      activeMoveTweens.length = 0;
      clearCheckmateSequence();
      clearSquareHighlights();
      clearHintHighlight();
      clearAllPieces();
      selectedSquare = null;
      validMoves = [];
      isAnimatingMove = false;
      gameOver = false;
      drawReason = null;
      enPassantTarget = null;
      halfMoveClock = 0;
      positionHistory = [];
      capturedByWhite = 0;
      capturedByBlack = 0;
      moveHistory = [];
      currentTurn = turn;
      playerColor = turn;
      for (const piece of pieces) {
        const instance = instantiatePiece(piece.type, piece.color, piece.r, piece.c);
        instance.hasMoved = Boolean(piece.hasMoved);
        boardState[piece.r][piece.c] = instance;
      }
      updateTurnUI();
      return true;
    }

    function setAcademyFenPosition(fen, options = {}) {
      if (!academyMode) return false;
      const parsed = parseFenPosition(fen || DEFAULT_START_FEN);
      if (!parsed) {
        console.warn('Cannot load academy FEN position: invalid FEN.');
        return false;
      }
      const isTactics = Boolean(options.tacticsMode);
      academyTutorialMode = !isTactics;
      academyTacticsMode = isTactics;
      aiSearchEpoch += 1;
      isSearchingAIMove = false;
      stockfishService.cancelPending();
      if (aiTimer) {
        clearTimeout(aiTimer);
        aiTimer = null;
      }
      activeMoveTweens.length = 0;
      clearCheckmateSequence();
      clearSquareHighlights();
      clearHintHighlight();
      clearAllPieces();
      selectedSquare = null;
      validMoves = [];
      isAnimatingMove = false;

      currentTurn = parsed.currentTurn;
      enPassantTarget = parsed.enPassantTarget ? { ...parsed.enPassantTarget } : null;
      halfMoveClock = parsed.halfMoveClock;
      positionHistory = Array.isArray(parsed.positionHistory) ? parsed.positionHistory.slice() : [];
      gameOver = Boolean(parsed.gameOver);
      drawReason = parsed.drawReason || null;
      moveHistory = [];

      let whiteCount = 0;
      let blackCount = 0;
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const cell = parsed.board[r][c];
          if (cell) {
            const inst = instantiatePiece(cell.type, cell.color, r, c);
            inst.hasMoved = Boolean(cell.hasMoved);
            boardState[r][c] = inst;
            if (cell.color === 'w') whiteCount += 1;
            else blackCount += 1;
          }
        }
      }
      capturedByWhite = Math.max(0, 16 - blackCount);
      capturedByBlack = Math.max(0, 16 - whiteCount);

      const viewSide =
        options.viewSide === 'b'
          ? 'b'
          : options.viewSide === 'w'
            ? 'w'
            : isTactics
              ? parsed.currentTurn
              : 'w';
      playerColor = isTactics ? parsed.currentTurn : viewSide;
      playerCamSide = viewSide;
      primaryCameraView = 'player';
      setActiveCamButton('btn-camera-view');
      notifyPrimaryCameraView();
      setCameraForSide(viewSide, Boolean(options.immediateCamera));

      renderer.shadowMap.needsUpdate = true;
      updateTurnUI();
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(
          new CustomEvent('wizardchess:academy-position', {
            detail: { fen: getFen(), currentTurn, playerColor, tacticsMode: isTactics }
          })
        );
      }
      return true;
    }

    function syncOpponentHologramVisibility() {
      opponentHologram.setModeVisible(!is2DModeActive && !academyMode && !analysisMode && ambienceMode !== 'park');
    }

    function setAnalysisMode(enabled) {
      if (gameMode === 'online' || academyMode) return false;
      const next = Boolean(enabled);
      if (analysisMode === next) return analysisMode;

      analysisMode = next;
      aiSearchEpoch += 1;
      isSearchingAIMove = false;
      stockfishService.cancelPending();
      if (aiTimer) {
        clearTimeout(aiTimer);
        aiTimer = null;
      }

      aiAutoPlay = !analysisMode;
      opponentHologram.setThinking(false);
      syncOpponentHologramVisibility();
      updateTurnUI();

      if (!analysisMode) {
        maybeScheduleAIMove();
      }

      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(
          new CustomEvent('wizardchess:analysis-mode', {
            detail: {
              enabled: analysisMode,
              fen: getFen(),
              currentTurn,
              playerColor,
            },
          })
        );
      }
      return analysisMode;
    }

    function loadCustomFenPosition(fen, options = {}) {
      if (gameMode === 'online' || academyMode) return false;
      const validation = validateAndNormalizeFen(fen || DEFAULT_START_FEN);
      if (!validation.ok || !validation.state || !validation.fen) {
        console.warn('Cannot load custom FEN position:', validation.error || 'invalid FEN');
        return false;
      }

      const parsed = validation.state;
      aiSearchEpoch += 1;
      isSearchingAIMove = false;
      stockfishService.newGame();
      if (aiTimer) {
        clearTimeout(aiTimer);
        aiTimer = null;
      }
      activeMoveTweens.length = 0;
      clearCheckmateSequence();
      if (activeDuelSavedCam) {
        camera.position.copy(activeDuelSavedCam.pos);
        orbitControls.target.copy(activeDuelSavedCam.target);
        activeDuelSavedCam = null;
      }
      orbitControls.enabled = true;
      clearAllPieces();
      clearSquareHighlights();
      clearHintHighlight();
      selectedSquare = null;
      validMoves = [];
      isAnimatingMove = false;

      currentTurn = parsed.currentTurn;
      enPassantTarget = parsed.enPassantTarget ? { ...parsed.enPassantTarget } : null;
      halfMoveClock = parsed.halfMoveClock;
      positionHistory = Array.isArray(parsed.positionHistory) ? parsed.positionHistory.slice() : [];
      gameOver = Boolean(parsed.gameOver);
      drawReason = parsed.drawReason || null;
      moveHistory = [];
      gameStartingFen = validation.fen;
      matchResultOverride = null;

      let whiteCount = 0;
      let blackCount = 0;
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const cell = parsed.board[r][c];
          if (cell) {
            const inst = instantiatePiece(cell.type, cell.color, r, c);
            inst.hasMoved = Boolean(cell.hasMoved);
            boardState[r][c] = inst;
            if (cell.color === 'w') whiteCount += 1;
            else blackCount += 1;
          }
        }
      }
      capturedByWhite = Math.max(0, 16 - blackCount);
      capturedByBlack = Math.max(0, 16 - whiteCount);

      if (options.viewSide === 'w' || options.viewSide === 'b') {
        playerColor = options.viewSide;
        if (options.orientCamera !== false) {
          playerCamSide = playerColor;
          primaryCameraView = 'player';
          setActiveCamButton('btn-camera-view');
          notifyPrimaryCameraView();
          setCameraForSide(playerColor, Boolean(options.immediateCamera));
        }
      }

      opponentHologram.setPlayerSide(playerColor, true);
      opponentHologram.setThinking(false);
      renderer.shadowMap.needsUpdate = true;
      updateTurnUI();

      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(
          new CustomEvent('wizardchess:reset', {
            detail: {
              fen: getFen(),
              currentTurn,
              playerColor,
              customFen: true,
              analysisMode,
            },
          })
        );
      }
      maybeScheduleAIMove();
      return true;
    }

    function setAmbienceMode(mode) {
      const targetMode = mode === 'park' ? 'park' : 'cathedral';
      ambienceMode = targetMode;

      if (targetMode === 'park') {
        if (!outdoorParkEnv) {
          outdoorParkEnv = createOutdoorParkEnvironment(scene, {
            boardSurfaceY: BOARD_SURFACE_Y,
            boardHalfWidth: 4.0 * BOARD_SQ_SIZE,
            maxAnisotropy: renderer.capabilities.getMaxAnisotropy()
          });
          scene.add(outdoorParkEnv.group);
        }
        outdoorParkEnv.group.visible = true;

        if (cathedralRoot) cathedralRoot.visible = false;
        for (const group of Object.values(sceneThemeGroups)) {
          group.visible = false;
        }
        for (const sp of brazierGlowSprites) {
          sp.visible = false;
        }
        for (const light of brazierLights) {
          light.intensity = 0;
        }
        for (const wLight of cathedralWindowLights) {
          wLight.intensity = 0;
        }

        if (!parkEnvMap) {
          parkEnvMap = createParkPMREMEnvironment(renderer);
        }
        scene.environment = parkEnvMap;
        if ('environmentIntensity' in scene) {
          scene.environmentIntensity = 0.55;
        }
        renderer.toneMappingExposure = 1.08;

        scene.background = new THREE.Color('#cbe4f9');
        scene.fog = new THREE.FogExp2('#d8e8f5', 0.011);

        hemiLight.color.set('#cce6fc');
        hemiLight.groundColor.set('#7a8e6c');
        hemiLight.intensity = 1.15;

        keyLight.color.set('#fff3db');
        keyLight.intensity = 2.25;
        keyLight.position.set(11, 16, 8);
        keyLight.shadow.camera.near = 1.0;
        keyLight.shadow.camera.far = 48.0;
        const dPark = 10.5;
        keyLight.shadow.camera.left = -dPark;
        keyLight.shadow.camera.right = dPark;
        keyLight.shadow.camera.top = dPark;
        keyLight.shadow.camera.bottom = -dPark;
        keyLight.shadow.camera.updateProjectionMatrix();

        rimLight.color.set('#d9ecff');
        rimLight.intensity = 0.45;
        southFillLight.color.set('#fff4dc');
        southFillLight.intensity = 0.4;

        camera.far = 95;
        camera.updateProjectionMatrix();

        if (lightSqMat) {
          lightSqMat.color.setHex(0xeceef2);
          lightSqMat.roughness = 0.62;
          lightSqMat.metalness = 0.02;
        }
        if (darkSqMat) {
          darkSqMat.color.setHex(0x181b20);
          darkSqMat.roughness = 0.58;
          darkSqMat.metalness = 0.06;
        }
        if (boardRimMat) {
          boardRimMat.color.setHex(0x686e78);
          boardRimMat.roughness = 0.74;
          boardRimMat.metalness = 0.06;
        }

        syncOpponentHologramVisibility();
        enforceCathedralBoundsAndSolidColumns(null, camera.position, orbitControls.target);
        renderer.shadowMap.needsUpdate = true;
        return 'park';
      }

      // Restore Gothic Cathedral Duel environment
      if (outdoorParkEnv) {
        outdoorParkEnv.group.visible = false;
      }
      if (cathedralRoot) cathedralRoot.visible = true;
      for (const sp of brazierGlowSprites) {
        sp.visible = true;
      }
      for (const wLight of cathedralWindowLights) {
        wLight.intensity = wLight.userData.baseIntensity || 4.2;
      }

      scene.environment = cathedralEnvMap;
      if ('environmentIntensity' in scene) {
        scene.environmentIntensity = 0.24;
      }
      renderer.toneMappingExposure = 1.24;

      keyLight.position.set(3.8, 8.5, 4.2);
      keyLight.shadow.camera.near = 1.0;
      keyLight.shadow.camera.far = 22.0;
      const dCath = 3.2;
      keyLight.shadow.camera.left = -dCath;
      keyLight.shadow.camera.right = dCath;
      keyLight.shadow.camera.top = dCath;
      keyLight.shadow.camera.bottom = -dCath;
      keyLight.shadow.camera.updateProjectionMatrix();

      camera.far = 65;
      camera.updateProjectionMatrix();

      if (lightSqMat) {
        lightSqMat.color.setHex(0xdcd3c2);
        lightSqMat.roughness = 0.38;
        lightSqMat.metalness = 0.06;
      }
      if (darkSqMat) {
        darkSqMat.color.setHex(0x14171f);
        darkSqMat.roughness = 0.28;
        darkSqMat.metalness = 0.18;
      }
      if (boardRimMat) {
        boardRimMat.color.copy(goldTrimMat.color);
        boardRimMat.roughness = goldTrimMat.roughness;
        boardRimMat.metalness = goldTrimMat.metalness;
      }

      scene.background = new THREE.Color(0x070a12);
      scene.fog = new THREE.FogExp2(0x080b14, 0.015);
      setSceneTheme(activeSceneTheme || 'mentor');
      syncOpponentHologramVisibility();
      enforceCathedralBoundsAndSolidColumns(null, camera.position, orbitControls.target);
      renderer.shadowMap.needsUpdate = true;
      return 'cathedral';
    }

    function getAmbienceMode() {
      return ambienceMode;
    }

    function enterAcademy(pieces, turn) {
      if (academyMode || !isValidAcademyPosition(pieces, turn)) {
        console.warn('Cannot enter academy: already active or position is invalid.');
        return false;
      }
      aiSearchEpoch += 1;
      isSearchingAIMove = false;
      stockfishService.cancelPending();
      completeCurrentMoveImmediately();
      if (aiTimer) {
        clearTimeout(aiTimer);
        aiTimer = null;
      }
      academySavedState = {
        board: captureBoardSnapshot(),
        moveHistory: moveHistory.slice(),
        startingFen: gameStartingFen,
        matchResultOverride,
        gameMode,
        playerColor,
        aiAutoPlay
      };
      academyMode = true;
      syncOpponentHologramVisibility();
      return setAcademyPosition(pieces, turn);
    }

    function enterAcademyTutorial(fen, options = {}) {
      const wasInAcademy = academyMode;
      if (!wasInAcademy) {
        aiSearchEpoch += 1;
        isSearchingAIMove = false;
        stockfishService.cancelPending();
        completeCurrentMoveImmediately();
        if (aiTimer) {
          clearTimeout(aiTimer);
          aiTimer = null;
        }
        academySavedState = {
          board: captureBoardSnapshot(),
          moveHistory: moveHistory.slice(),
          startingFen: gameStartingFen,
          matchResultOverride,
          gameMode,
          playerColor,
          aiAutoPlay
        };
        academyMode = true;
        syncOpponentHologramVisibility();
      }

      const ok = setAcademyFenPosition(fen || DEFAULT_START_FEN, options);
      if (!ok && !wasInAcademy) {
        academyMode = false;
        academyTutorialMode = false;
        academyTacticsMode = false;
        academySavedState = null;
        syncOpponentHologramVisibility();
        return false;
      }
      return ok;
    }

    function enterTacticsPuzzle(fen, options = {}) {
      return enterAcademyTutorial(fen || DEFAULT_START_FEN, {
        ...options,
        tacticsMode: true
      });
    }

    function setTacticsFenPosition(fen, options = {}) {
      return setAcademyFenPosition(fen || DEFAULT_START_FEN, {
        ...options,
        tacticsMode: true
      });
    }

    function executeTutorialMove(fromSquare, toSquare, promotion) {
      if (!academyMode || !academyTutorialMode) return false;
      const fromCoords = squareToCoords(fromSquare);
      const toCoords = squareToCoords(toSquare);
      if (!fromCoords || !toCoords) return false;
      if (isAnimatingMove) {
        completeCurrentMoveImmediately();
      }
      return executeChessMove(fromCoords.r, fromCoords.c, toCoords.r, toCoords.c, {
        promotion,
        tutorialStep: true
      });
    }

    function executeTacticsMove(fromSquare, toSquare, promotion, options = {}) {
      if (!academyMode || !academyTacticsMode) return false;
      const fromCoords = squareToCoords(fromSquare);
      const toCoords = squareToCoords(toSquare);
      if (!fromCoords || !toCoords) return false;
      if (isAnimatingMove) {
        completeCurrentMoveImmediately();
      }
      return executeChessMove(fromCoords.r, fromCoords.c, toCoords.r, toCoords.c, {
        promotion,
        tacticsAutoReply: Boolean(options.isAutoReply),
        instant: Boolean(options.instant)
      });
    }

    function takeOverAcademyGame(preferredPlayerColor = 'w') {
      if (!academyMode) return false;
      completeCurrentMoveImmediately();
      gameStartingFen = getFen();
      matchResultOverride = null;
      academySavedState = null;
      academyMode = false;
      academyTutorialMode = false;
      academyTacticsMode = false;
      gameMode = 'single';
      aiAutoPlay = true;
      playerColor = preferredPlayerColor === 'b' ? 'b' : 'w';
      moveHistory = [];
      if (positionHistory.length === 0) {
        positionHistory = [computePositionKey()];
      }
      opponentHologram.setPlayerSide(playerColor, true);
      syncOpponentHologramVisibility();
      opponentHologram.setThinking(false);
      opponentHologram.triggerReaction('idle');
      playerCamSide = playerColor;
      primaryCameraView = 'player';
      setActiveCamButton('btn-camera-view');
      notifyPrimaryCameraView();
      setCameraForSide(playerColor, false);
      renderer.shadowMap.needsUpdate = true;
      updateTurnUI();
      maybeScheduleAIMove();
      return true;
    }

    function exitAcademy() {
      if (!academyMode || !academySavedState) return false;
      const saved = academySavedState;
      academySavedState = null;
      academyMode = false;
      academyTutorialMode = false;
      academyTacticsMode = false;
      gameMode = saved.gameMode;
      playerColor = saved.playerColor;
      aiAutoPlay = saved.aiAutoPlay;
      const restored = restoreBoardSnapshot(saved.board);
      if (!restored) {
        console.error('Could not restore the saved chess game after academy.');
        return false;
      }
      moveHistory = saved.moveHistory;
      gameStartingFen = saved.startingFen || DEFAULT_START_FEN;
      matchResultOverride = saved.matchResultOverride || null;
      playerCamSide = playerColor;
      primaryCameraView = 'player';
      setActiveCamButton('btn-camera-view');
      notifyPrimaryCameraView();
      setCameraForSide(playerColor, false);
      opponentHologram.setPlayerSide(playerColor, true);
      syncOpponentHologramVisibility();
      maybeScheduleAIMove();
      return true;
    }

    function applyOnlineHologram(roomState, assignedColor) {
      const enemyColor = assignedColor === 'w' ? 'b' : 'w';
      const enemyAvatar = roomState?.players?.[enemyColor]?.avatar || 'mentor';
      setSceneTheme(enemyAvatar);
      opponentHologram.setPlayerSide(assignedColor, true);
      syncOpponentHologramVisibility();
      opponentHologram.setThinking(false);
    }

    function showOnlineOutcomeBanner(outcome) {
      const overlay = document.getElementById('checkmate-overlay');
      const crownEl = document.getElementById('checkmate-crown');
      const titleEl = document.getElementById('checkmate-title');
      const subEl = document.getElementById('checkmate-subtitle');
      const replayBtn = document.getElementById('btn-checkmate-replay');
      const newGameBtn = document.getElementById('btn-checkmate-newgame');

      const winner = outcome?.winner || null;
      const winnerName = winner === 'w' ? 'Beli' : 'Crni';
      let title = 'Kraj partije';
      let subtitle = 'Partija je završena';
      let crown = winner === 'w' ? '♔' : winner === 'b' ? '♚' : '⚖';

      if (outcome?.reason === 'resign') {
        title = 'Predaja';
        subtitle = `${winnerName} pobeđuje • Protivnik je predao`;
      } else if (outcome?.reason === 'timeout') {
        title = 'Isteklo vreme';
        subtitle = `${winnerName} pobeđuje • Vreme je isteklo`;
      } else if (outcome?.reason === 'draw_agreed') {
        title = 'Dogovoreni remi';
        subtitle = 'Igrači su se saglasili za remi';
        crown = '⚖';
      } else if (outcome?.reason === 'stalemate') {
        title = 'Pat — Remi';
        subtitle = 'Nema legalnih poteza • Partija je nerešena';
        crown = '⚖';
      } else if (outcome?.reason === 'repetition') {
        title = 'Remi';
        subtitle = 'Trostruko ponavljanje pozicije';
        crown = '⚖';
      } else if (outcome?.reason === 'fifty-move') {
        title = 'Remi';
        subtitle = 'Pravilo 50 poteza bez napredovanja';
        crown = '⚖';
      }

      if (crownEl) crownEl.textContent = crown;
      if (titleEl) titleEl.textContent = title;
      if (subEl) subEl.textContent = subtitle;
      if (replayBtn) replayBtn.style.display = outcome?.reason === 'checkmate' ? 'inline-flex' : 'none';
      if (newGameBtn) newGameBtn.textContent = gameMode === 'online' ? 'Traži revanš' : 'Nova partija';
      if (overlay) overlay.classList.add('visible');
      checkmateState.bannerVisible = true;
    }

    function endOnlineMatch(outcome, options = {}) {
      if (gameMode !== 'online') return false;
      gameOver = true;
      const reason = outcome?.reason || null;
      const winner = outcome?.winner || null;
      matchResultOverride =
        winner === 'w' ? '1-0' : winner === 'b' ? '0-1' : '1/2-1/2';

      if (reason === 'stalemate' || reason === 'repetition' || reason === 'fifty-move') {
        drawReason = reason;
      } else if (reason === 'draw_agreed') {
        drawReason = 'draw_agreed';
      }

      if (reason === 'checkmate') {
        const defeated = winner === 'w' ? 'b' : 'w';
        if (!options.skipKingFall && !is2DModeActive && !checkmateState.active) {
          triggerCheckmateSequence(defeated, winner);
        } else {
          showCheckmateBanner(winner, defeated);
        }
      } else {
        showOnlineOutcomeBanner(outcome);
      }

      opponentHologram.setThinking(false);
      if (winner) {
        opponentHologram.triggerReaction(winner === playerColor ? 'defeat' : 'victory');
      } else {
        opponentHologram.triggerReaction('draw');
      }
      updateTurnUI();
      return true;
    }

    function syncOnlineSnapshot(roomState, assignedColor, options = {}) {
      if (!roomState || !roomState.chess) return false;
      aiSearchEpoch += 1;
      isSearchingAIMove = false;
      stockfishService.cancelPending();
      if (academyMode) {
        academySavedState = null;
        academyMode = false;
        academyTutorialMode = false;
        academyTacticsMode = false;
      }
      if (aiTimer) {
        clearTimeout(aiTimer);
        aiTimer = null;
      }
      activeMoveTweens.length = 0;
      clearCheckmateSequence();
      for (const d of shatterDebris) {
        if (d.mesh) scene.remove(d.mesh);
      }
      shatterDebris.length = 0;
      impactFlashLight.intensity = 0;
      impactFlashLight.visible = false;
      if (activeDuelSavedCam) {
        camera.position.copy(activeDuelSavedCam.pos);
        orbitControls.target.copy(activeDuelSavedCam.target);
        activeDuelSavedCam = null;
      }
      orbitControls.enabled = true;
      orbitControls.update();

      clearAllPieces();
      clearSquareHighlights();
      clearHintHighlight();
      selectedSquare = null;
      validMoves = [];
      isAnimatingMove = false;

      gameMode = 'online';
      aiAutoPlay = false;
      analysisMode = false;
      playerColor = assignedColor === 'b' ? 'b' : 'w';

      const chess = roomState.chess;
      currentTurn = chess.currentTurn === 'b' ? 'b' : 'w';
      gameOver = Boolean(chess.gameOver || roomState.status === 'ended');
      drawReason = chess.drawReason || null;
      enPassantTarget = chess.enPassantTarget ? { ...chess.enPassantTarget } : null;
      halfMoveClock = typeof chess.halfMoveClock === 'number' ? chess.halfMoveClock : 0;
      positionHistory = Array.isArray(chess.positionHistory) ? chess.positionHistory.slice() : [];

      let whiteCount = 0;
      let blackCount = 0;
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const cell = chess.board?.[r]?.[c];
          if (cell) {
            const inst = instantiatePiece(cell.type, cell.color, r, c);
            inst.hasMoved = Boolean(cell.hasMoved);
            boardState[r][c] = inst;
            if (cell.color === 'w') whiteCount += 1;
            else blackCount += 1;
          }
        }
      }
      capturedByWhite = Math.max(0, 16 - blackCount);
      capturedByBlack = Math.max(0, 16 - whiteCount);

      const mvCount = Math.max(0, Number(chess.moveCount) || 0);
      gameStartingFen = mvCount === 0 ? DEFAULT_START_FEN : getFen();
      matchResultOverride =
        roomState.status === 'ended' && roomState.outcome
          ? roomState.outcome.winner === 'w'
            ? '1-0'
            : roomState.outcome.winner === 'b'
              ? '0-1'
              : '1/2-1/2'
          : null;
      moveHistory = Array.from({ length: mvCount }, (_, idx) => ({
        snapshot: null,
        move: idx === mvCount - 1 && chess.lastMove ? chess.lastMove : null
      }));

      if (options.orientCamera !== false) {
        const viewSide = playerColor === 'b' ? 'b' : 'w';
        playerCamSide = viewSide;
        primaryCameraView = 'player';
        setActiveCamButton('btn-camera-view');
        notifyPrimaryCameraView();
        setCameraForSide(viewSide, Boolean(options.immediateCamera));
      }

      applyOnlineHologram(roomState, playerColor);
      renderer.shadowMap.needsUpdate = true;
      updateTurnUI();

      if (roomState.status === 'ended' && roomState.outcome?.reason) {
        endOnlineMatch(roomState.outcome, { skipKingFall: Boolean(options.skipKingFall) });
      }

      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('wizardchess:online-sync'));
      }
      return true;
    }

    function enterOnlineMode(roomState, assignedColor) {
      const ok = syncOnlineSnapshot(roomState, assignedColor, {
        orientCamera: true,
        immediateCamera: false
      });
      if (ok) {
        opponentHologram.triggerReaction('idle');
      }
      return ok;
    }

    function applyOnlineMove(move, roomState, assignedColor) {
      if (gameMode !== 'online' || !move) return false;
      completeCurrentMoveImmediately();
      const movingPiece = boardState[move.fromR]?.[move.fromC];
      if (!movingPiece || movingPiece.color !== currentTurn) {
        return syncOnlineSnapshot(roomState, assignedColor || playerColor, {
          orientCamera: false
        });
      }
      const ok = executeChessMove(move.fromR, move.fromC, move.toR, move.toC, {
        promotion: move.promotion,
        fromServer: true,
        instant: is2DModeActive
      });
      if (!ok && roomState) {
        return syncOnlineSnapshot(roomState, assignedColor || playerColor, {
          orientCamera: false
        });
      }
      return ok;
    }

    function exitOnlineMode() {
      gameMode = 'single';
      analysisMode = false;
      aiAutoPlay = true;
      playerColor = 'w';
      resetChessBoard(true, { force: true });
      return true;
    }

    function resetChessBoard(orientCamera = true, options = {}) {
      if (gameMode === 'online' && !options.force) return false;
      academyTutorialMode = false;
      academyTacticsMode = false;
      aiSearchEpoch += 1;
      isSearchingAIMove = false;
      stockfishService.newGame();
      if (aiTimer) {
        clearTimeout(aiTimer);
        aiTimer = null;
      }
      activeMoveTweens.length = 0;
      clearCheckmateSequence();
      if (activeDuelSavedCam) {
        camera.position.copy(activeDuelSavedCam.pos);
        orbitControls.target.copy(activeDuelSavedCam.target);
        activeDuelSavedCam = null;
      }
      orbitControls.enabled = true;
      clearAllPieces();
      clearSquareHighlights();
      clearHintHighlight();
      selectedSquare = null;
      validMoves = [];
      currentTurn = 'w';
      isAnimatingMove = false;
      gameOver = false;
      drawReason = null;
      enPassantTarget = null;
      halfMoveClock = 0;
      capturedByWhite = 0;
      capturedByBlack = 0;
      moveHistory = [];
      gameStartingFen = DEFAULT_START_FEN;
      matchResultOverride = null;

      const backRow = ['rook', 'knight', 'bishop', 'queen', 'king', 'bishop', 'knight', 'rook'];
      for (let c = 0; c < 8; c++) {
        boardState[7][c] = instantiatePiece(backRow[c], 'w', 7, c);
        boardState[6][c] = instantiatePiece('pawn', 'w', 6, c);
        boardState[1][c] = instantiatePiece('pawn', 'b', 1, c);
        boardState[0][c] = instantiatePiece(backRow[c], 'b', 0, c);
      }
      positionHistory = [computePositionKey()];

      if (orientCamera) {
        const viewSide = playerColor === 'b' ? 'b' : 'w';
        playerCamSide = viewSide;
        primaryCameraView = 'player';
        setActiveCamButton('btn-cam-player');
        notifyPrimaryCameraView();
        setCameraForSide(viewSide, false);
      }

      opponentHologram.setPlayerSide(playerColor, false);
      opponentHologram.setThinking(false);
      opponentHologram.triggerReaction('idle');

      renderer.shadowMap.needsUpdate = true;
      updateTurnUI();
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(
          new CustomEvent('wizardchess:reset', {
            detail: {
              fen: getFen(),
              currentTurn,
              playerColor,
            },
          })
        );
      }
      maybeScheduleAIMove();
    }

    function rebuildBoardPiecesForActiveSet(previousPieceSet) {
      completeCurrentMoveImmediately();
      selectedSquare = null;
      validMoves = [];
      clearSquareHighlights();
      clearHintHighlight();

      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const piece = boardState[r][c];
          if (!piece) continue;

          if (piece.actions) {
            for (const action of Object.values(piece.actions)) action.stop();
          }
          if (piece.mixer) {
            const mixerIndex = activeMixers.indexOf(piece.mixer);
            if (mixerIndex >= 0) activeMixers.splice(mixerIndex, 1);
          }
          if (piece.mesh) {
            scene.remove(piece.mesh);
            if (previousPieceSet === 'ancient' || previousPieceSet === 'dragon' || previousPieceSet === 'medieval') {
              piece.mesh.traverse((child) => {
                if (child.isMesh) child.geometry.dispose();
              });
            }
          }

          const replacement = instantiatePiece(piece.type, piece.color, r, c);
          replacement.hasMoved = Boolean(piece.hasMoved);
          boardState[r][c] = replacement;
        }
      }

      renderer.shadowMap.needsUpdate = true;
    }

    function setPieceSet(pieceSetId) {
      if (!PIECE_SET_IDS.includes(pieceSetId)) {
        console.warn(`Unknown chess piece set: ${pieceSetId}`);
        return false;
      }
      desiredPieceSet = pieceSetId;

      if (!initialAssetsLoaded) {
        activePieceSet = pieceSetId;
        return true;
      }

      if (pieceSetId === activePieceSet) return true;

      const isBoardFitTarget =
        pieceSetId === 'vitez' || pieceSetId === 'srpski' || pieceSetId === 'klasicni';
      const targetTemplates =
        pieceSetId === 'vitez'
          ? vitezPieceTemplates
          : pieceSetId === 'srpski'
            ? srpskiPieceTemplates
            : klasicniPieceTemplates;
      const isTargetReady =
        !isBoardFitTarget ||
        PIECE_TYPES.every((t) => Boolean(targetTemplates[`${t}_w`]?.scene && targetTemplates[`${t}_b`]?.scene));

      if (!isTargetReady) {
        if (loadBoardFitSetLazy) {
          if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
            window.dispatchEvent(
              new CustomEvent('wizardchess:pieceset-loading', { detail: { setId: pieceSetId, loading: true } })
            );
          }
          loadBoardFitSetLazy(pieceSetId).then((loadedOk) => {
            if (loadedOk && desiredPieceSet === pieceSetId) {
              const previousPieceSet = activePieceSet;
              activePieceSet = pieceSetId;
              rebuildBoardPiecesForActiveSet(previousPieceSet);
            } else if (!loadedOk && desiredPieceSet === pieceSetId) {
              desiredPieceSet = activePieceSet;
            }
            if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
              window.dispatchEvent(
                new CustomEvent('wizardchess:pieceset-loading', {
                  detail: { setId: activePieceSet, loading: false, failed: !loadedOk }
                })
              );
            }
          });
        }
        return true;
      }

      const previousPieceSet = activePieceSet;
      activePieceSet = pieceSetId;
      rebuildBoardPiecesForActiveSet(previousPieceSet);
      return true;
    }

    // =========================================================================
    // Legal Chess Move Generation (Including Check Filtering)
    // =========================================================================
    function getPseudoMovesForPiece(r, c, board = boardState, epTarget = board === boardState ? enPassantTarget : null) {
      const piece = board[r][c];
      if (!piece) return [];
      const moves = [];
      const { type, color } = piece;
      const dir = color === 'w' ? -1 : 1;

      const inBounds = (nr, nc) => nr >= 0 && nr < 8 && nc >= 0 && nc < 8;
      const addMove = (nr, nc) => {
        if (!inBounds(nr, nc)) return false;
        const target = board[nr][nc];
        if (!target) {
          moves.push({ r: nr, c: nc, capture: false });
          return true;
        } else if (target.color !== color) {
          moves.push({ r: nr, c: nc, capture: true });
          return false;
        }
        return false;
      };

      if (type === 'pawn') {
        if (inBounds(r + dir, c) && !board[r + dir][c]) {
          moves.push({ r: r + dir, c, capture: false });
          const startRow = color === 'w' ? 6 : 1;
          if (r === startRow && !board[r + dir * 2][c]) {
            moves.push({ r: r + dir * 2, c, capture: false });
          }
        }
        for (const dc of [-1, 1]) {
          if (inBounds(r + dir, c + dc)) {
            const target = board[r + dir][c + dc];
            if (target && target.color !== color) {
              moves.push({ r: r + dir, c: c + dc, capture: true });
            } else if (
              !target &&
              epTarget &&
              epTarget.r === r + dir &&
              epTarget.c === c + dc &&
              epTarget.color !== color
            ) {
              moves.push({
                r: r + dir,
                c: c + dc,
                capture: true,
                enPassant: true,
                capturedR: epTarget.pawnR,
                capturedC: epTarget.pawnC
              });
            }
          }
        }
      } else if (type === 'knight') {
        const jumps = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
        for (const [dr, dc] of jumps) addMove(r + dr, c + dc);
      } else if (type === 'king') {
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (dr !== 0 || dc !== 0) addMove(r + dr, c + dc);
          }
        }
      } else {
        const dirs = [];
        if (type === 'rook' || type === 'queen') dirs.push([-1,0],[1,0],[0,-1],[0,1]);
        if (type === 'bishop' || type === 'queen') dirs.push([-1,-1],[-1,1],[1,-1],[1,1]);
        for (const [dr, dc] of dirs) {
          for (let step = 1; step < 8; step++) {
            if (!addMove(r + dr * step, c + dc * step)) break;
          }
        }
      }
      return moves;
    }

    function isKingInCheck(color, board = boardState) {
      let kingR = -1;
      let kingC = -1;
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const p = board[r][c];
          if (p && p.color === color && p.type === 'king') {
            kingR = r;
            kingC = c;
            break;
          }
        }
      }
      if (kingR === -1) return true;
      const oppColor = color === 'w' ? 'b' : 'w';
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const p = board[r][c];
          if (p && p.color === oppColor) {
            const oppMoves = getPseudoMovesForPiece(r, c, board);
            if (oppMoves.some((m) => m.r === kingR && m.c === kingC)) {
              return true;
            }
          }
        }
      }
      return false;
    }

    function getLegalMovesForPiece(r, c) {
      const piece = boardState[r][c];
      if (!piece) return [];
      const pseudo = getPseudoMovesForPiece(r, c, boardState, enPassantTarget);
      const legal = [];
      for (const m of pseudo) {
        const savedTarget = boardState[m.r][m.c];
        const savedEpPawn = m.enPassant ? boardState[m.capturedR]?.[m.capturedC] : null;
        boardState[m.r][m.c] = piece;
        boardState[r][c] = null;
        if (m.enPassant) {
          boardState[m.capturedR][m.capturedC] = null;
        }
        const inCheck = isKingInCheck(piece.color, boardState);
        boardState[r][c] = piece;
        boardState[m.r][m.c] = savedTarget;
        if (m.enPassant) {
          boardState[m.capturedR][m.capturedC] = savedEpPawn;
        }
        if (!inCheck) legal.push(m);
      }

      // Castling (Kingside O-O to c=6, Queenside O-O-O to c=2)
      const homeRow = piece.color === 'w' ? 7 : 0;
      if (
        piece.type === 'king' &&
        !piece.hasMoved &&
        r === homeRow &&
        c === 4 &&
        !isKingInCheck(piece.color, boardState)
      ) {
        // Kingside (O-O: King e->g [4->6], Rook h->f [7->5])
        const kRook = boardState[homeRow][7];
        if (
          kRook &&
          kRook.type === 'rook' &&
          kRook.color === piece.color &&
          !kRook.hasMoved &&
          !boardState[homeRow][5] &&
          !boardState[homeRow][6]
        ) {
          boardState[homeRow][5] = piece;
          boardState[homeRow][4] = null;
          const checkF = isKingInCheck(piece.color, boardState);
          boardState[homeRow][6] = piece;
          boardState[homeRow][5] = null;
          const checkG = isKingInCheck(piece.color, boardState);
          boardState[homeRow][4] = piece;
          boardState[homeRow][6] = null;
          if (!checkF && !checkG) {
            legal.push({ r: homeRow, c: 6, capture: false, castle: 'k', rookFromC: 7, rookToC: 5 });
          }
        }
        // Queenside (O-O-O: King e->c [4->2], Rook a->d [0->3])
        const qRook = boardState[homeRow][0];
        if (
          qRook &&
          qRook.type === 'rook' &&
          qRook.color === piece.color &&
          !qRook.hasMoved &&
          !boardState[homeRow][1] &&
          !boardState[homeRow][2] &&
          !boardState[homeRow][3]
        ) {
          boardState[homeRow][3] = piece;
          boardState[homeRow][4] = null;
          const checkD = isKingInCheck(piece.color, boardState);
          boardState[homeRow][2] = piece;
          boardState[homeRow][3] = null;
          const checkC = isKingInCheck(piece.color, boardState);
          boardState[homeRow][4] = piece;
          boardState[homeRow][2] = null;
          if (!checkD && !checkC) {
            legal.push({ r: homeRow, c: 2, capture: false, castle: 'q', rookFromC: 0, rookToC: 3 });
          }
        }
      }

      return legal;
    }

    function getAllLegalMoves(color) {
      const all = [];
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const p = boardState[r][c];
          if (p && p.color === color) {
            const moves = getLegalMovesForPiece(r, c);
            for (const m of moves) {
              all.push({
                fromR: r,
                fromC: c,
                toR: m.r,
                toC: m.c,
                capture: m.capture,
                enPassant: Boolean(m.enPassant),
                capturedR: m.capturedR,
                capturedC: m.capturedC,
                castle: m.castle,
                rookFromC: m.rookFromC,
                rookToC: m.rookToC
              });
            }
          }
        }
      }
      return all;
    }

    // =========================================================================
    // Square Highlights
    // =========================================================================
    function clearSquareHighlights() {
      while (squareHighlightsGroup.children.length > 0) {
        squareHighlightsGroup.remove(squareHighlightsGroup.children[0]);
      }
      selectedPieceAura.visible = false;
    }

    function showSquareHighlights(r, c, moves) {
      clearSquareHighlights();
      const selGeo = new THREE.RingGeometry(0.115, 0.155, 32);
      selGeo.rotateX(-Math.PI / 2);
      const selMat = new THREE.MeshBasicMaterial({ color: 0xf5d76e, side: THREE.DoubleSide });
      const selMesh = new THREE.Mesh(selGeo, selMat);
      const selPos = boardToWorld(r, c);
      selMesh.position.set(selPos.x, BOARD_SURFACE_Y + 0.01, selPos.z);
      squareHighlightsGroup.add(selMesh);
      selectedPieceAura.position.set(selPos.x, 0, selPos.z);
      selectedPieceAura.visible = true;

      for (const m of moves) {
        const pos = boardToWorld(m.r, m.c);
        if (m.capture) {
          const capGeo = new THREE.RingGeometry(0.12, 0.16, 32);
          capGeo.rotateX(-Math.PI / 2);
          const capMat = new THREE.MeshBasicMaterial({ color: 0xe63946, side: THREE.DoubleSide });
          const capMesh = new THREE.Mesh(capGeo, capMat);
          capMesh.position.set(pos.x, BOARD_SURFACE_Y + 0.012, pos.z);
          squareHighlightsGroup.add(capMesh);
        } else {
          const dotGeo = new THREE.CircleGeometry(0.06, 24);
          dotGeo.rotateX(-Math.PI / 2);
          const dotMat = new THREE.MeshBasicMaterial({
            color: 0x4ea8de,
            transparent: true,
            opacity: 0.85,
            side: THREE.DoubleSide
          });
          const dotMesh = new THREE.Mesh(dotGeo, dotMat);
          dotMesh.position.set(pos.x, BOARD_SURFACE_Y + 0.01, pos.z);
          squareHighlightsGroup.add(dotMesh);
        }
      }
    }

    function clearHintHighlight(dispatchEvent = true) {
      activeHintCoords = null;
      while (hintHighlightsGroup.children.length > 0) {
        const child = hintHighlightsGroup.children[0];
        hintHighlightsGroup.remove(child);
        if (child.geometry) child.geometry.dispose();
        if (child.material) child.material.dispose();
      }
      if (dispatchEvent && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('wizardchess:hint', { detail: null }));
      }
    }

    function showHintHighlight(fromR, fromC, toR, toC) {
      clearHintHighlight(false);
      activeHintCoords = { fromR, fromC, toR, toC };
      const fromPos = boardToWorld(fromR, fromC);
      const toPos = boardToWorld(toR, toC);

      const fromGeo = new THREE.RingGeometry(0.12, 0.162, 32);
      fromGeo.rotateX(-Math.PI / 2);
      const fromMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
      });
      const fromMesh = new THREE.Mesh(fromGeo, fromMat);
      fromMesh.position.set(fromPos.x, BOARD_SURFACE_Y + 0.014, fromPos.z);
      hintHighlightsGroup.add(fromMesh);

      const toGeo = new THREE.RingGeometry(0.11, 0.162, 32);
      toGeo.rotateX(-Math.PI / 2);
      const toMat = new THREE.MeshBasicMaterial({
        color: 0xfacc15,
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
      });
      const toMesh = new THREE.Mesh(toGeo, toMat);
      toMesh.position.set(toPos.x, BOARD_SURFACE_Y + 0.015, toPos.z);
      hintHighlightsGroup.add(toMesh);

      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(
          new CustomEvent('wizardchess:hint', {
            detail: { fromR, fromC, toR, toC },
          })
        );
      }
    }

    function getFallbackBestMove() {
      if (gameOver || academyMode || gameMode === 'online') return null;
      const chosen = chooseHardAIMove(currentTurn);
      if (!chosen) return null;
      const fileChars = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
      const pieceType = boardState[chosen.fromR]?.[chosen.fromC]?.type || undefined;
      const promotion = chosen.promotion || (pieceType === 'pawn' && (chosen.toR === 0 || chosen.toR === 7) ? 'queen' : undefined);
      return {
        fromR: chosen.fromR,
        fromC: chosen.fromC,
        toR: chosen.toR,
        toC: chosen.toC,
        fromSquare: `${fileChars[chosen.fromC]}${8 - chosen.fromR}`,
        toSquare: `${fileChars[chosen.toC]}${8 - chosen.toR}`,
        pieceType,
        promotion,
      };
    }

    function evaluatePositionFallback() {
      try {
        if (gameOver) {
          if (isKingInCheck(currentTurn, boardState)) {
            return {
              whiteCp: currentTurn === 'w' ? -10000 : 10000,
              mateIn: 0,
            };
          }
          return { whiteCp: 0, mateIn: null };
        }
        const rawScore = searchEvalWithQuiescence(currentTurn, 'w', 2, -Infinity, Infinity, 0);
        if (!Number.isFinite(rawScore)) {
          return {
            whiteCp: Math.max(-9500, Math.min(9500, Math.round(evaluateSearchPosition('w')))),
            mateIn: null,
          };
        }
        if (Math.abs(rawScore) >= 99000) {
          const plies = Math.max(1, 100000 - Math.abs(rawScore));
          const moves = Math.ceil(plies / 2);
          const mateIn = rawScore > 0 ? moves : -moves;
          const whiteCp = rawScore > 0 ? 10000 - moves * 10 : -10000 + moves * 10;
          return { whiteCp, mateIn };
        }
        return {
          whiteCp: Math.max(-9500, Math.min(9500, Math.round(rawScore))),
          mateIn: null,
        };
      } catch {
        return null;
      }
    }

    function getFen() {
      return boardToFen(boardState, {
        currentTurn,
        enPassantTarget,
        halfMoveClock,
        moveCount: moveHistory.length,
      });
    }

    function getMoveHistory() {
      const fileChars = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
      const toSq = (r, c) => `${fileChars[c]}${8 - r}`;
      let hasIncompleteHistory = false;
      const moves = [];
      for (const entry of moveHistory) {
        const m = entry?.move;
        if (
          !m ||
          !Number.isInteger(m.fromR) ||
          !Number.isInteger(m.fromC) ||
          !Number.isInteger(m.toR) ||
          !Number.isInteger(m.toC)
        ) {
          hasIncompleteHistory = true;
          continue;
        }
        moves.push({
          from: toSq(m.fromR, m.fromC),
          to: toSq(m.toR, m.toC),
          promotion: m.promotion || undefined,
        });
      }
      let result = matchResultOverride || '*';
      if (result === '*' && gameOver) {
        if (drawReason) {
          result = '1/2-1/2';
        } else if (checkmateState?.winnerColor === 'w') {
          result = '1-0';
        } else if (checkmateState?.winnerColor === 'b') {
          result = '0-1';
        } else if (isKingInCheck(currentTurn, boardState)) {
          result = currentTurn === 'w' ? '0-1' : '1-0';
        }
      }
      return {
        startingFen: gameStartingFen,
        currentFen: getFen(),
        hasIncompleteHistory,
        moves,
        moveCount: moveHistory.length,
        result,
        playerColor,
        gameMode,
      };
    }

    // =========================================================================
    // Stone Shatter Debris Physics (Shared VBO to avoid mid-attack GPU buffer allocation)
    // =========================================================================
    const sharedShardGeo = new THREE.DodecahedronGeometry(1, 0);

    function spawnStoneShatter(worldPos, color) {
      const mat = color === 'w' ? whitePieceMat : blackPieceMat;
      for (let i = 0; i < 32; i++) {
        const sz = 0.024 + Math.random() * 0.048;
        const frag = new THREE.Mesh(sharedShardGeo, mat);
        frag.scale.setScalar(sz);
        frag.position.set(
          worldPos.x + (Math.random() - 0.5) * 0.16,
          worldPos.y + 0.10 + Math.random() * 0.28,
          worldPos.z + (Math.random() - 0.5) * 0.16
        );
        frag.castShadow = true;
        scene.add(frag);
        shatterDebris.push({
          mesh: frag,
          baseScale: sz,
          vel: new THREE.Vector3(
            (Math.random() - 0.5) * 2.2,
            1.2 + Math.random() * 2.0,
            (Math.random() - 0.5) * 2.2
          ),
          rotVel: new THREE.Vector3(
            Math.random() * 9,
            Math.random() * 9,
            Math.random() * 9
          ),
          life: 2.2
        });
      }
      impactFlashLight.position.set(worldPos.x, worldPos.y + 0.4, worldPos.z);
      impactFlashLight.intensity = 7.5;
    }

    // =========================================================================
    // Concrete 3D Piece Dimensions & Anti-Clipping Collision Constants
    // =========================================================================
    const PIECE_HEIGHTS = {
      pawn: 0.36,
      rook: 0.46,
      knight: 0.50,
      bishop: 0.51,
      queen: 0.55,
      king: 0.59
    };
    const MIN_PIECE_SEP = 0.318; // Stone pedestal diameter is ~0.29m; 0.318m enforces a solid concrete gap
    const MELEE_STANDOFF = 0.36; // Optimal melee standoff (1.06 squares) so sword blades visibly bridge the gap and cleave into defender before burst

    // =========================================================================
    // Smooth Attack Camera & Move Execution Choreography
    // =========================================================================
    function executeChessMove(fromR, fromC, toR, toC, options = {}) {
      const piece = boardState[fromR]?.[fromC];
      if (!piece || isAnimatingMove || gameOver) return false;
      if (piece.color !== currentTurn) return false;

      const targetOnDest = boardState[toR]?.[toC];
      // Strictly forbid friendly fire (a piece can never move onto or attack a piece of the same color)
      if (targetOnDest && targetOnDest.color === piece.color) {
        return false;
      }

      const legalForPiece = getLegalMovesForPiece(fromR, fromC);
      const matchedLegal = legalForPiece.find((m) => m.r === toR && m.c === toC);
      if (!matchedLegal) {
        return false;
      }

      const isPromotion = piece.type === 'pawn' && (toR === 0 || toR === 7);
      const promoType =
        isPromotion && PROMOTION_TYPES.includes(options.promotion) ? options.promotion : 'queen';

      if (!academyMode && gameMode === 'online' && !options.fromServer) {
        if (piece.color !== playerColor) return false;
        clearSquareHighlights();
        selectedSquare = null;
        validMoves = [];
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
          window.dispatchEvent(
            new CustomEvent('wizardchess:online-move-submit', {
              detail: {
                fromR,
                fromC,
                toR,
                toC,
                promotion: isPromotion ? promoType : undefined
              }
            })
          );
        }
        return true;
      }
      const isEnPassant = Boolean(matchedLegal.enPassant);
      const epCapturedR = isEnPassant ? matchedLegal.capturedR : -1;
      const epCapturedC = isEnPassant ? matchedLegal.capturedC : -1;
      const captured = isEnPassant ? boardState[epCapturedR]?.[epCapturedC] : targetOnDest;
      const isCapture = Boolean(captured);
      const skipCaptureDuel = Boolean(options.tutorialStep || academyTutorialMode) || analysisMode || academyTacticsMode;
      const animateCaptureDuel = isCapture && !skipCaptureDuel;
      const nextEnPassantTarget =
        piece.type === 'pawn' && Math.abs(toR - fromR) === 2
          ? {
              r: (fromR + toR) / 2,
              c: fromC,
              pawnR: toR,
              pawnC: toC,
              color: piece.color
            }
          : null;

      moveHistory.push({
        snapshot: captureBoardSnapshot(),
        move: {
          color: piece.color,
          pieceType: piece.type,
          fromR,
          fromC,
          toR,
          toC,
          capture: isCapture,
          enPassant: isEnPassant,
          castle: matchedLegal.castle || undefined,
          promotion: isPromotion ? promoType : undefined
        }
      });

      isAnimatingMove = true;
      activeCamTransition = null;
      clearSquareHighlights();
      clearHintHighlight();
      selectedSquare = null;
      validMoves = [];

      const startPos = boardToWorld(fromR, fromC);
      const endPos = boardToWorld(toR, toC);
      const dx = endPos.x - startPos.x;
      const dz = endPos.z - startPos.z;
      const dist = Math.hypot(dx, dz) || 1;
      const dirX = dx / dist;
      const dirZ = dz / dist;
      const moveHeading = Math.atan2(dx, dz);
      piece.mesh.rotation.y = moveHeading;

      // Detect Castling (King moves 2 files horizontally: e1->g1/c1 or e8->g8/c8) and animate the Rook simultaneously
      const isCastling = piece.type === 'king' && fromR === toR && Math.abs(toC - fromC) === 2;
      const castleRookFromC = isCastling ? (toC > fromC ? 7 : 0) : -1;
      const castleRookToC = isCastling ? (toC > fromC ? 5 : 3) : -1;
      const castleRook = isCastling ? boardState[fromR][castleRookFromC] : null;
      const castleRookStartPos = castleRook ? boardToWorld(fromR, castleRookFromC) : null;
      const castleRookEndPos = castleRook ? boardToWorld(fromR, castleRookToC) : null;

      const executeInstantly = Boolean(options.instant || is2DModeActive);
      if (!executeInstantly) {
        playPieceClip(piece, 'Move', true, 0.10);
        if (castleRook && castleRook.mesh) {
          const rDx = castleRookEndPos.x - castleRookStartPos.x;
          const rDz = castleRookEndPos.z - castleRookStartPos.z;
          castleRook.mesh.rotation.y = Math.atan2(rDx, rDz);
          playPieceClip(castleRook, 'Move', true, 0.10);
        }
      }

      // Defending enemy statue turns to face the incoming attacker shield-to-shield
      if (animateCaptureDuel && captured && captured.mesh) {
        captured.mesh.rotation.y = Math.atan2(-dx, -dz);
      }

      // Full Concrete Standoff Distance for Melee Strike (0.36m for multi-square captures, scaled to 0.76*dist for 1-square captures so attacker always steps forward)
      const stopOffset = animateCaptureDuel ? Math.min(MELEE_STANDOFF, dist * 0.76) : 0;
      const strikePos = new THREE.Vector3(
        endPos.x - dirX * stopOffset,
        BOARD_SURFACE_Y,
        endPos.z - dirZ * stopOffset
      );

      // Collect all bystander pieces (both friendly and enemy) on the board for concrete collision avoidance
      const bystanders = [];
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const other = boardState[r][c];
          if (other && other !== piece && other !== captured && other.mesh) {
            bystanders.push({
              piece: other,
              homePos: boardToWorld(r, c),
              height: PIECE_HEIGHTS[other.type] || 0.45
            });
          }
        }
      }

      // Pre-analyze Knight path vs bystanders so Knights cleanly skirt single blockers or vault high over walls
      const segDx = (animateCaptureDuel ? strikePos.x : endPos.x) - startPos.x;
      const segDz = (animateCaptureDuel ? strikePos.z : endPos.z) - startPos.z;
      const segLen = Math.hypot(segDx, segDz) || 0.001;
      const segUx = segDx / segLen;
      const segUz = segDz / segLen;
      const segPerpX = -segUz;
      const segPerpZ = segUx;

      let knightLateralSign = 0;
      let knightVaultPeak = 0;
      if (piece.type === 'knight') {
        let blockedPosSide = false;
        let blockedNegSide = false;
        let maxBlockerHeight = 0;
        for (const b of bystanders) {
          const relX = b.homePos.x - startPos.x;
          const relZ = b.homePos.z - startPos.z;
          const proj = relX * segUx + relZ * segUz;
          if (proj > 0.04 && proj < segLen - 0.04) {
            const signedPerp = relX * segPerpX + relZ * segPerpZ;
            if (Math.abs(signedPerp) < MIN_PIECE_SEP) {
              if (signedPerp >= 0) blockedPosSide = true;
              if (signedPerp <= 0) blockedNegSide = true;
              if (b.height > maxBlockerHeight) maxBlockerHeight = b.height;
            }
          }
        }
        if (blockedPosSide && !blockedNegSide) {
          knightLateralSign = -1; // Skirt cleanly around the open -perp channel
        } else if (blockedNegSide && !blockedPosSide) {
          knightLateralSign = 1;  // Skirt cleanly around the open +perp channel
        } else if (blockedPosSide && blockedNegSide) {
          // Solid wall of pieces across both L-channels: vault high above the tallest blocker's crown/helmet
          knightVaultPeak = maxBlockerHeight + 0.09;
        }
      }

      function resetBystandersToHome() {
        for (const b of bystanders) {
          b.piece.mesh.position.copy(b.homePos);
        }
      }

      // Concrete 3D Trajectory Solver: enforces zero mesh intersection against all friendly & enemy bystanders
      const isDiagonalSlide =
        Math.abs(toR - fromR) === Math.abs(toC - fromC) &&
        Math.abs(toR - fromR) >= 1 &&
        piece.type !== 'knight';

      function applyConcreteTrajectory(u, fromVec, toVec) {
        const ease = animateCaptureDuel ? (0.28 * u + 0.72 * easeInOutCubic(u)) : easeInOutCubic(u);
        let bx = fromVec.x + (toVec.x - fromVec.x) * ease;
        let bz = fromVec.z + (toVec.z - fromVec.z) * ease;
        let by = BOARD_SURFACE_Y;

        const archSin = Math.sin(u * Math.PI);

        if (piece.type === 'knight') {
          if (knightLateralSign !== 0) {
            // Curve horizontally through the open L-corridor
            bx += segPerpX * knightLateralSign * 0.165 * archSin;
            bz += segPerpZ * knightLateralSign * 0.165 * archSin;
            by = BOARD_SURFACE_Y + archSin * 0.06;
          } else if (knightVaultPeak > 0) {
            // Broad, high stone-steed vault that clears the full height of blocking pieces
            by = BOARD_SURFACE_Y + Math.pow(archSin, 0.65) * knightVaultPeak;
          } else {
            by = BOARD_SURFACE_Y + archSin * 0.06;
          }
        }

        // Check every bystander (friendly or enemy) for concrete 3D non-penetration
        const effectiveMinSep = isDiagonalSlide ? 0.262 : MIN_PIECE_SEP;
        for (const b of bystanders) {
          const hx = b.homePos.x;
          const hz = b.homePos.z;
          const dHomeX = bx - hx;
          const dHomeZ = bz - hz;
          const dHome = Math.hypot(dHomeX, dHomeZ);

          // If the moving piece is already vertically above this bystander's top + 2.5cm margin, no horizontal push needed
          if (by >= BOARD_SURFACE_Y + b.height + 0.025) {
            b.piece.mesh.position.copy(b.homePos);
            continue;
          }

          // When squeezing diagonally between adjacent pieces, bystanders subtly yield outward within their square
          if (dHome < 0.36 && dHome > 0.001 && knightVaultPeak === 0) {
            const yieldProx = Math.max(0, (0.36 - dHome) / 0.36) * archSin;
            const yieldDist = Math.min(0.068, yieldProx * 0.082);
            b.piece.mesh.position.set(
              hx - (dHomeX / dHome) * yieldDist,
              BOARD_SURFACE_Y,
              hz - (dHomeZ / dHome) * yieldDist
            );
          } else {
            b.piece.mesh.position.copy(b.homePos);
          }

          // Hard concrete cylinder separation against bystander's instantaneous position
          const curBx = b.piece.mesh.position.x;
          const curBz = b.piece.mesh.position.z;
          const sepX = bx - curBx;
          const sepZ = bz - curBz;
          const sepDist = Math.hypot(sepX, sepZ);

          if (sepDist < effectiveMinSep) {
            if (piece.type === 'knight' && knightVaultPeak > 0) {
              // Ensure Knight pedestal bottom clears the blocker's crown/helmet
              by = Math.max(by, BOARD_SURFACE_Y + b.height + 0.03);
            } else if (sepDist > 0.0001) {
              const push = effectiveMinSep - sepDist;
              bx += (sepX / sepDist) * push;
              bz += (sepZ / sepDist) * push;
            } else {
              bx += segPerpX * effectiveMinSep;
              bz += segPerpZ * effectiveMinSep;
            }
          }
        }

        piece.mesh.position.set(bx, by, bz);
      }

      // Save Player Camera State for Smooth Eased Entry & Return
      const savedCamPos = camera.position.clone();
      const savedTarget = orbitControls.target.clone();

      // Calculate Optimal Unobstructed 3/4 Duel Camera Angle
      const midPoint = new THREE.Vector3(
        (strikePos.x + endPos.x) * 0.5,
        BOARD_SURFACE_Y + 0.32,
        (strikePos.z + endPos.z) * 0.5
      );

      // Score both perpendicular sides for foreground bystander occlusion across both mid and close camera poses
      const perpA = new THREE.Vector3(-dirZ, 0, dirX);
      const perpB = new THREE.Vector3(dirZ, 0, -dirX);
      const camFromMid = new THREE.Vector3().subVectors(savedCamPos, midPoint);
      const prefPerp = camFromMid.dot(perpA) >= 0 ? perpA : perpB;
      const altPerp = prefPerp === perpA ? perpB : perpA;

      function scoreDuelPerpOcclusion(perpVec) {
        let penalty = 0;
        const probes = [
          { perpMul: 1.24, dirMul: -0.34 },
          { perpMul: 0.92, dirMul: 0.14 }
        ];
        for (const pr of probes) {
          const camX = midPoint.x + perpVec.x * pr.perpMul + dirX * pr.dirMul;
          const camZ = midPoint.z + perpVec.z * pr.perpMul + dirZ * pr.dirMul;
          const rayX = midPoint.x - camX;
          const rayZ = midPoint.z - camZ;
          const rayLenSq = Math.max(0.0001, rayX * rayX + rayZ * rayZ);
          for (const b of bystanders) {
            const bPos = b.piece && b.piece.mesh ? b.piece.mesh.position : b.homePos;
            if (!bPos) continue;
            const px = bPos.x - camX;
            const pz = bPos.z - camZ;
            const t = (px * rayX + pz * rayZ) / rayLenSq;
            if (t > 0.10 && t < 0.98) {
              const cx = camX + rayX * t;
              const cz = camZ + rayZ * t;
              const distB = Math.hypot(bPos.x - cx, bPos.z - cz);
              if (distB < 0.44) {
                penalty += (0.44 - distB) * 12.0;
              }
            }
          }
        }
        return penalty;
      }

      const chosenPerp =
        scoreDuelPerpOcclusion(prefPerp) > scoreDuelPerpOcclusion(altPerp) + 0.25 ? altPerp : prefPerp;

      // Continuous Quadratic Bezier 3/4 orbit-and-dolly arc (savedCamPos -> duelCamMid -> duelCamClose)
      // so the attack camera glides in a single unbroken C-infinity sweep across approach + strike without ever stalling at tApproach
      const duelCamMid = new THREE.Vector3(
        midPoint.x + chosenPerp.x * 1.34 - dirX * 0.44,
        BOARD_SURFACE_Y + 0.96,
        midPoint.z + chosenPerp.z * 1.34 - dirZ * 0.44
      );
      const duelCamClose = new THREE.Vector3(
        midPoint.x + chosenPerp.x * 0.92 + dirX * 0.18,
        BOARD_SURFACE_Y + 0.74,
        midPoint.z + chosenPerp.z * 0.92 + dirZ * 0.18
      );
      const duelTargetStart = new THREE.Vector3(
        strikePos.x + dirX * 0.10,
        BOARD_SURFACE_Y + 0.34,
        strikePos.z + dirZ * 0.10
      );
      const duelTargetEnd = new THREE.Vector3(
        endPos.x - dirX * 0.05,
        BOARD_SURFACE_Y + 0.30,
        endPos.z - dirZ * 0.05
      );

      function evalQuadraticBezier(outVec, p0, p1, p2, t) {
        const inv = 1 - t;
        const c0 = inv * inv;
        const c1 = 2 * inv * t;
        const c2 = t * t;
        outVec.set(
          c0 * p0.x + c1 * p1.x + c2 * p2.x,
          c0 * p0.y + c1 * p1.y + c2 * p2.y,
          c0 * p0.z + c1 * p1.z + c2 * p2.z
        );
      }

      if (animateCaptureDuel) {
        activeDuelSavedCam = {
          pos: savedCamPos.clone(),
          target: savedTarget.clone()
        };
        orbitControls.enabled = false;
        cameraTelemetry.lastAttackSamples = [];
        cameraTelemetry.attackCount += 1;
        cameraTelemetry.maxStepDelta = 0;
        cameraTelemetry.minCombatSeparation = Infinity;
      } else {
        cameraTelemetry.lastSpaceMoveSamples = [];
      }

      // Distance-scaled piece movement duration (slowed by ~12-18% + scaled per square so 4-5 space Bishop/Rook/Queen glides feel weighty and unhurried):
      // - 1 square move: 0.64s
      // - 4-5 square move: 1.10s - 1.29s
      const squaresMoved = Math.max(1, Math.hypot(toR - fromR, toC - fromC));
      const stdMoveDuration = Number((0.64 + Math.max(0, squaresMoved - 1) * 0.14).toFixed(3));
      const atkProfile = ATTACK_SYNC_PROFILES[piece.type] || ATTACK_SYNC_PROFILES.queen;
      const SWING_START_CLIP_TIME = atkProfile.swingStartClip;
      const CONTACT_CLIP_TIME = atkProfile.contactClip; // Weapon physically strikes defender, triggering flash & flinch
      const BLOW_CLIP_TIME = atkProfile.blowClip;       // After visible weapon impact, defender explodes into stone shards
      const tApproach = animateCaptureDuel
        ? Number((0.66 + Math.max(0, squaresMoved - 1) * 0.125).toFixed(3))
        : stdMoveDuration;
      const tContact = animateCaptureDuel ? (tApproach + CONTACT_CLIP_TIME / atkProfile.timeScale) : stdMoveDuration;
      const tImpact = animateCaptureDuel ? (tApproach + BLOW_CLIP_TIME / atkProfile.timeScale) : stdMoveDuration;
      const tStrikeDone = animateCaptureDuel ? (tImpact + 0.48) : stdMoveDuration;
      // Slower, distance-aware post-attack camera return (~1.30s - 1.60s instead of 0.64s)
      const camReturnDist = savedCamPos.distanceTo(duelCamClose);
      const returnDuration = animateCaptureDuel ? Number((1.18 + Math.min(0.42, camReturnDist * 0.10)).toFixed(3)) : 0;
      const totalDuration = animateCaptureDuel ? (tStrikeDone + returnDuration) : stdMoveDuration;

      if (!animateCaptureDuel) {
        cameraTelemetry.lastSpaceMoveDuration = stdMoveDuration;
        cameraTelemetry.lastSquaresMoved = Number(squaresMoved.toFixed(3));
      } else {
        cameraTelemetry.lastCaptureTiming = {
          pieceType: piece.type,
          squaresMoved: Number(squaresMoved.toFixed(3)),
          tApproach: Number(tApproach.toFixed(3)),
          tContact: Number(tContact.toFixed(3)),
          tImpact: Number(tImpact.toFixed(3)),
          tStrikeDone: Number(tStrikeDone.toFixed(3)),
          returnDuration: Number(returnDuration.toFixed(3)),
          totalDuration: Number(totalDuration.toFixed(3))
        };
      }

      let elapsed = 0;
      let attackAnimStarted = false;
      let defenderFlinchTriggered = false;
      let shatterTriggered = false;
      let capturedRemovedEarly = false;
      let impactActualTime = tImpact;
      const postShatterPiecePos = strikePos.clone();
      const postStrikePiecePos = strikePos.clone();
      let prevCamPos = camera.position.clone();
      let prevPiecePos = piece.mesh.position.clone();

      function finishMove() {
        resetBystandersToHome();
        if (captured) {
          disposePieceResources(captured, activePieceSet);
        }
        if (isEnPassant && epCapturedR >= 0 && epCapturedC >= 0) {
          boardState[epCapturedR][epCapturedC] = null;
        }
        boardState[fromR][fromC] = null;
        boardState[toR][toC] = piece;
        piece.r = toR;
        piece.c = toC;
        piece.hasMoved = true;

        if (isCastling && castleRook) {
          boardState[fromR][castleRookFromC] = null;
          boardState[fromR][castleRookToC] = castleRook;
          castleRook.r = fromR;
          castleRook.c = castleRookToC;
          castleRook.hasMoved = true;
          if (castleRook.mesh) {
            castleRook.mesh.position.copy(castleRookEndPos);
            castleRook.mesh.rotation.y = castleRook.color === 'w' ? Math.PI : 0;
          }
          playPieceClip(castleRook, 'Idle', true, 0.18);
        }

        // Pawn Promotion (Queen, Rook, Bishop, or Knight)
        if (isPromotion) {
          disposePieceResources(piece, activePieceSet);
          const promoted = instantiatePiece(promoType, piece.color, toR, toC);
          promoted.hasMoved = true;
          boardState[toR][toC] = promoted;
        } else {
          piece.mesh.position.copy(endPos);
          piece.mesh.rotation.y = piece.color === 'w' ? Math.PI : 0;
          playPieceClip(piece, 'Idle', true, 0.18);
        }

        if (isCapture) {
          if (piece.color === 'w') capturedByWhite += 1;
          else capturedByBlack += 1;
        }
        if (animateCaptureDuel && !executeInstantly) {
          activeDuelSavedCam = null;
          camera.position.copy(savedCamPos);
          orbitControls.target.copy(savedTarget);
          orbitControls.enabled = true;
          orbitControls.update();
        }

        enPassantTarget = nextEnPassantTarget;
        currentTurn = currentTurn === 'w' ? 'b' : 'w';
        isAnimatingMove = false;

        if (!academyMode || academyTutorialMode) {
          halfMoveClock = piece.type === 'pawn' || isCapture ? 0 : halfMoveClock + 1;
          const posKey = computePositionKey();
          positionHistory.push(posKey);
          const repetitions = positionHistory.reduce((acc, k) => (k === posKey ? acc + 1 : acc), 0);
          if (repetitions >= 3) {
            drawReason = 'repetition';
            gameOver = true;
          } else if (halfMoveClock >= 100) {
            drawReason = 'fifty-move';
            gameOver = true;
          }
        }

        updateTurnUI();

        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
          const fileChars = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
          const fromSquare = `${fileChars[fromC] || '?'}${8 - fromR}`;
          const toSquare = `${fileChars[toC] || '?'}${8 - toR}`;
          const nextInCheck = isKingInCheck(currentTurn, boardState);
          const isMate = Boolean(gameOver && nextInCheck && !drawReason);
          const moveDetail = {
            move: {
              color: piece.color,
              pieceType: piece.type,
              fromSquare,
              toSquare,
              capture: isCapture,
              enPassant: isEnPassant,
              castle: matchedLegal.castle || undefined,
              promotion: isPromotion ? promoType : undefined
            },
            currentTurn,
            gameOver,
            isCheckmate: isMate,
            drawReason,
            inCheck: nextInCheck,
            moveCount: moveHistory.length,
            playerColor,
            fen: getFen()
          };
          window.dispatchEvent(
            academyMode
              ? new CustomEvent('wizardchess:academy-move', {
                  detail: {
                    ...moveDetail,
                    isCheckmate: isMate,
                    tutorialStep: Boolean(options.tutorialStep),
                    tacticsAutoReply: Boolean(options.tacticsAutoReply)
                  }
                })
              : new CustomEvent('wizardchess:move', { detail: moveDetail })
          );

          if (!academyMode) {
            opponentHologram.setThinking(false);
            if (isMate) {
              opponentHologram.triggerReaction(piece.color === playerColor ? 'defeat' : 'victory');
            } else if (drawReason) {
              opponentHologram.triggerReaction('draw');
            } else if (nextInCheck) {
              opponentHologram.triggerReaction('check');
            } else if (isCapture) {
              opponentHologram.triggerReaction(piece.color === playerColor ? 'playerCapture' : 'aiCapture');
            } else {
              opponentHologram.triggerReaction(piece.color === playerColor ? 'playerMove' : 'aiMove');
            }
          }
        }

        maybeScheduleAIMove();
      }

      if (executeInstantly) {
        if (activeDuelSavedCam) {
          camera.position.copy(activeDuelSavedCam.pos);
          orbitControls.target.copy(activeDuelSavedCam.target);
          activeDuelSavedCam = null;
          orbitControls.enabled = true;
          orbitControls.update();
        }
        finishMove();
        return true;
      }

      function stepMove(dt) {
        elapsed += dt;

        if (!animateCaptureDuel) {
          const u = Math.min(1, elapsed / totalDuration);
          applyConcreteTrajectory(u, startPos, endPos);
          if (isCapture && captured && captured.mesh && !capturedRemovedEarly && u >= 0.78) {
            capturedRemovedEarly = true;
            scene.remove(captured.mesh);
          }
          if (isCastling && castleRook && castleRook.mesh) {
            const rEase = easeInOutCubic(u);
            castleRook.mesh.position.set(
              castleRookStartPos.x + (castleRookEndPos.x - castleRookStartPos.x) * rEase,
              BOARD_SURFACE_Y + Math.sin(u * Math.PI) * 0.05,
              castleRookStartPos.z + (castleRookEndPos.z - castleRookStartPos.z) * rEase
            );
          }
          const pDelta = piece.mesh.position.distanceTo(prevPiecePos);
          prevPiecePos.copy(piece.mesh.position);
          cameraTelemetry.lastSpaceMoveSamples.push({
            t: Number(elapsed.toFixed(3)),
            u: Number(u.toFixed(3)),
            piecePos: [
              Number(piece.mesh.position.x.toFixed(3)),
              Number(piece.mesh.position.y.toFixed(3)),
              Number(piece.mesh.position.z.toFixed(3))
            ],
            pieceStep: Number(pDelta.toFixed(4))
          });
          if (u >= 1) {
            finishMove();
            return true;
          }
          return false;
        }

        // Capture Sequence with Continuous C-infinity Quadratic Bezier Camera & Zero-Freeze Piece Choreography
        let phaseName = 'approach';
        if (elapsed <= tStrikeDone) {
          // Single unbroken C-infinity camera arc across both approach and strike (never stops at tApproach!)
          const uActive = Math.min(1, elapsed / tStrikeDone);
          const sActive = 0.38 * uActive + 0.62 * easeInOutCubic(uActive);
          evalQuadraticBezier(camera.position, savedCamPos, duelCamMid, duelCamClose, sActive);
          evalQuadraticBezier(orbitControls.target, savedTarget, duelTargetStart, duelTargetEnd, sActive);

          if (elapsed <= tApproach) {
            // Phase 1: Smooth Glide-In to Concrete Standoff Position
            phaseName = 'approach';
            const u = Math.min(1, elapsed / tApproach);
            applyConcreteTrajectory(u, startPos, strikePos);
          } else {
            // Phase 2: Rigged Attack (Continuous Stalk -> Physical Weapon Impact -> Shatter Burst -> Follow-Through Advance)
            phaseName = 'strike';
            if (!attackAnimStarted) {
              attackAnimStarted = true;
              playPieceClip(piece, 'Attack', false, 0.08);
            }

            // Keep any bystanders immediately adjacent to strikePos yielded slightly outward during the weapon swing
            for (const b of bystanders) {
              const dxB = strikePos.x - b.homePos.x;
              const dzB = strikePos.z - b.homePos.z;
              const dB = Math.hypot(dxB, dzB);
              if (dB < 0.42 && dB > 0.001) {
                const yieldDist = ((0.42 - dB) / 0.42) * 0.068;
                b.piece.mesh.position.set(
                  b.homePos.x - (dxB / dB) * yieldDist,
                  BOARD_SURFACE_Y,
                  b.homePos.z - (dzB / dB) * yieldDist
                );
              } else {
                b.piece.mesh.position.copy(b.homePos);
              }
            }

            const atkClipTime = (elapsed - tApproach) * atkProfile.timeScale;

            // Keep attacker continuously moving forward during wind-up stalk, downward strike, and post-shatter follow-through
            if (!shatterTriggered && captured && captured.mesh) {
              const stalkLead = 0.028;
              let lungeOffset = 0;
              if (atkClipTime < SWING_START_CLIP_TIME) {
                const windupProgress = Math.min(1, atkClipTime / Math.max(0.05, SWING_START_CLIP_TIME));
                lungeOffset = windupProgress * stalkLead;
              } else {
                const slashPhase = Math.min(
                  1,
                  (atkClipTime - SWING_START_CLIP_TIME) / Math.max(0.05, BLOW_CLIP_TIME - SWING_START_CLIP_TIME)
                );
                lungeOffset =
                  stalkLead + Math.sin(slashPhase * Math.PI * 0.85) * Math.max(0.018, atkProfile.maxLunge - stalkLead);
              }
              piece.mesh.position.set(
                strikePos.x + dirX * lungeOffset,
                BOARD_SURFACE_Y,
                strikePos.z + dirZ * lungeOffset
              );
              if (atkClipTime < CONTACT_CLIP_TIME) {
                captured.mesh.position.copy(endPos);
              } else {
                // Weapon makes physical impact on defender before defender bursts
                const shoveProgress = Math.min(
                  1,
                  (atkClipTime - CONTACT_CLIP_TIME) / Math.max(0.04, BLOW_CLIP_TIME - CONTACT_CLIP_TIME)
                );
                const shoveDist = shoveProgress * 0.045;
                captured.mesh.position.set(
                  endPos.x + dirX * shoveDist,
                  BOARD_SURFACE_Y,
                  endPos.z + dirZ * shoveDist
                );
              }

              const curSep = piece.mesh.position.distanceTo(captured.mesh.position);
              if (curSep < (cameraTelemetry.minCombatSeparation ?? Infinity)) {
                cameraTelemetry.minCombatSeparation = Number(curSep.toFixed(3));
              }
            }

            // Contact: weapon physically strikes defender
            if (
              !defenderFlinchTriggered &&
              (atkClipTime >= CONTACT_CLIP_TIME || elapsed >= tContact + 0.06)
            ) {
              defenderFlinchTriggered = true;
              if (captured) {
                playPieceClip(captured, 'Shatter', false, 0.04);
                impactFlashLight.position.set(
                  endPos.x - dirX * 0.08,
                  BOARD_SURFACE_Y + 0.28,
                  endPos.z - dirZ * 0.08
                );
                impactFlashLight.intensity = 4.5;
              }
            }

            // Blow Burst: after visible weapon impact & follow-through, defender explodes into stone shards!
            if (!shatterTriggered && (atkClipTime >= BLOW_CLIP_TIME || elapsed >= tImpact + 0.06)) {
              shatterTriggered = true;
              impactActualTime = elapsed;
              postShatterPiecePos.copy(piece.mesh.position);
              if (captured && captured.mesh) {
                const shatterOrigin = captured.mesh.position.clone();
                scene.remove(captured.mesh);
                spawnStoneShatter(shatterOrigin, captured.color);
              }
            }

            // Immediately after shattering defender, attacker smoothly begins advancing toward endPos (no post-impact freeze!)
            if (shatterTriggered) {
              const postStrikeSpan = Math.max(0.08, tStrikeDone - impactActualTime);
              const uFollow = Math.min(1, Math.max(0, (elapsed - impactActualTime) / postStrikeSpan));
              piece.mesh.position.lerpVectors(postShatterPiecePos, endPos, uFollow * 0.38);
              postStrikePiecePos.copy(piece.mesh.position);
            }

            // Subtle damped perpendicular impact vibration right when the blow shatters the defender
            if (shatterTriggered && elapsed >= impactActualTime && elapsed <= impactActualTime + 0.26) {
              const shakeProgress = (elapsed - impactActualTime) / 0.26;
              const decay = (1 - shakeProgress) * (1 - shakeProgress);
              const amp = 0.024 * decay;
              camera.position.y += Math.sin(shakeProgress * Math.PI * 8) * amp;
            }
          }
        } else {
          // Phase 3: Complete Advance onto Captured Square & Smooth Unhurried Camera Ease-Back
          phaseName = 'return';
          const uReturn = Math.min(1, (elapsed - tStrikeDone) / Math.max(0.1, totalDuration - tStrikeDone));
          const easeRet = easeInOutCubic(uReturn);
          const pieceAdvanceBlend = 0.35 * uReturn + 0.65 * easeRet;

          piece.mesh.position.lerpVectors(postStrikePiecePos, endPos, pieceAdvanceBlend);
          camera.position.lerpVectors(duelCamClose, savedCamPos, easeRet);
          orbitControls.target.lerpVectors(duelTargetEnd, savedTarget, easeRet);
        }

        camera.lookAt(orbitControls.target);

        const stepDelta = camera.position.distanceTo(prevCamPos);
        const pieceStepDelta = piece.mesh.position.distanceTo(prevPiecePos);
        if (stepDelta > cameraTelemetry.maxStepDelta) {
          cameraTelemetry.maxStepDelta = stepDelta;
        }
        prevCamPos.copy(camera.position);
        prevPiecePos.copy(piece.mesh.position);

        cameraTelemetry.lastAttackSamples.push({
          t: Number(elapsed.toFixed(3)),
          phase: phaseName,
          camStep: Number(stepDelta.toFixed(4)),
          pieceStep: Number(pieceStepDelta.toFixed(4)),
          pos: [
            Number(camera.position.x.toFixed(3)),
            Number(camera.position.y.toFixed(3)),
            Number(camera.position.z.toFixed(3))
          ],
          target: [
            Number(orbitControls.target.x.toFixed(3)),
            Number(orbitControls.target.y.toFixed(3)),
            Number(orbitControls.target.z.toFixed(3))
          ],
          piecePos: [
            Number(piece.mesh.position.x.toFixed(3)),
            Number(piece.mesh.position.y.toFixed(3)),
            Number(piece.mesh.position.z.toFixed(3))
          ]
        });

        if (elapsed >= totalDuration) {
          finishMove();
          return true;
        }
        return false;
      }

      activeMoveTweens.push(stepMove);
      return true;
    }

    const activeMoveTweens = [];

    // =========================================================================
    // Single-Player Tactical AI (Auto-Plays Opponent Turn + Manual AI Button)
    // =========================================================================
    function chooseEasyAIMove(color) {
      const legalMoves = getAllLegalMoves(color);
      if (legalMoves.length === 0) return null;

      let bestScore = -Infinity;
      let bestCandidates = [];

      for (const m of legalMoves) {
        const piece = boardState[m.fromR][m.fromC];
        const target = m.enPassant ? boardState[m.capturedR]?.[m.capturedC] : boardState[m.toR][m.toC];
        let score = 0;

        // Material gain on capture
        if (target) {
          score += PIECE_VALUES[target.type] * 1.15 - PIECE_VALUES[piece.type] * 0.08;
        }

        // Center control bonus
        const centerDist = Math.abs(3.5 - m.toR) + Math.abs(3.5 - m.toC);
        score += (7 - centerDist) * 8;

        // Pawn advancement bonus
        if (piece.type === 'pawn') {
          const advance = color === 'w' ? (6 - m.toR) : (m.toR - 1);
          score += advance * 12;
        }

        // Simulate move to check if destination is hanging or gives check
        const savedDest = boardState[m.toR][m.toC];
        const savedEp = m.enPassant ? boardState[m.capturedR]?.[m.capturedC] : null;
        boardState[m.toR][m.toC] = piece;
        boardState[m.fromR][m.fromC] = null;
        if (m.enPassant) {
          boardState[m.capturedR][m.capturedC] = null;
        }
        const oppColor = color === 'w' ? 'b' : 'w';
        if (isKingInCheck(oppColor, boardState)) {
          score += 45;
        }
        // Check if opponent can recapture on destination square
        for (let rr = 0; rr < 8; rr++) {
          for (let cc = 0; cc < 8; cc++) {
            const opp = boardState[rr][cc];
            if (opp && opp.color === oppColor) {
              const oppMoves = getPseudoMovesForPiece(rr, cc, boardState, null);
              if (oppMoves.some((om) => om.r === m.toR && om.c === m.toC)) {
                score -= PIECE_VALUES[piece.type] * 0.75;
                break;
              }
            }
          }
        }
        boardState[m.fromR][m.fromC] = piece;
        boardState[m.toR][m.toC] = savedDest;
        if (m.enPassant) {
          boardState[m.capturedR][m.capturedC] = savedEp;
        }

        // Small jitter so AI varies openings
        score += (Math.random() - 0.5) * 14;

        if (score > bestScore + 1) {
          bestScore = score;
          bestCandidates = [m];
        } else if (Math.abs(score - bestScore) <= 1) {
          bestCandidates.push(m);
        }
      }

      return bestCandidates[Math.floor(Math.random() * bestCandidates.length)] || legalMoves[0];
    }

    function applySearchMove(move) {
      const piece = boardState[move.fromR][move.fromC];
      const captured = boardState[move.toR][move.toC];
      const epCaptured = move.enPassant ? boardState[move.capturedR]?.[move.capturedC] : null;
      const prevEnPassant = enPassantTarget;
      const originalPieceType = piece.type;
      const originalHasMoved = piece.hasMoved;
      let rook = null;
      let originalRookHasMoved = false;

      boardState[move.fromR][move.fromC] = null;
      if (move.enPassant) {
        boardState[move.capturedR][move.capturedC] = null;
      }
      boardState[move.toR][move.toC] = piece;
      piece.hasMoved = true;

      enPassantTarget =
        originalPieceType === 'pawn' && Math.abs(move.toR - move.fromR) === 2
          ? {
              r: (move.fromR + move.toR) / 2,
              c: move.fromC,
              pawnR: move.toR,
              pawnC: move.toC,
              color: piece.color
            }
          : null;

      if (piece.type === 'king' && Math.abs(move.toC - move.fromC) === 2) {
        const rookFromC = move.toC > move.fromC ? 7 : 0;
        const rookToC = move.toC > move.fromC ? 5 : 3;
        rook = boardState[move.fromR][rookFromC];
        if (rook) {
          originalRookHasMoved = rook.hasMoved;
          boardState[move.fromR][rookFromC] = null;
          boardState[move.fromR][rookToC] = rook;
          rook.hasMoved = true;
        }
      }

      if (piece.type === 'pawn' && (move.toR === 0 || move.toR === 7)) {
        piece.type = 'queen';
      }

      return () => {
        enPassantTarget = prevEnPassant;
        piece.type = originalPieceType;
        piece.hasMoved = originalHasMoved;
        boardState[move.fromR][move.fromC] = piece;
        boardState[move.toR][move.toC] = captured;
        if (move.enPassant) {
          boardState[move.capturedR][move.capturedC] = epCaptured;
        }
        if (rook) {
          const rookFromC = move.toC > move.fromC ? 7 : 0;
          const rookToC = move.toC > move.fromC ? 5 : 3;
          boardState[move.fromR][rookFromC] = rook;
          boardState[move.fromR][rookToC] = null;
          rook.hasMoved = originalRookHasMoved;
        }
      };
    }

    function evaluateSearchPosition(color) {
      let score = 0;
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const piece = boardState[r][c];
          if (!piece) continue;

          const sign = piece.color === color ? 1 : -1;
          score += sign * PIECE_VALUES[piece.type];
          const centerDistance = Math.abs(3.5 - r) + Math.abs(3.5 - c);
          if (piece.type === 'knight' || piece.type === 'bishop') {
            score += sign * Math.max(0, 4 - centerDistance) * 8;
          } else if (piece.type === 'pawn') {
            const advance = piece.color === 'w' ? 6 - r : r - 1;
            score += sign * (advance * 8 + Math.max(0, 4 - centerDistance) * 3);
          }
        }
      }
      if (isKingInCheck(color, boardState)) score -= 35;
      if (isKingInCheck(color === 'w' ? 'b' : 'w', boardState)) score += 35;
      return score;
    }

    function chooseMediumAIMove(color) {
      const legalMoves = getAllLegalMoves(color);
      if (legalMoves.length === 0) return null;

      const opponentColor = color === 'w' ? 'b' : 'w';
      let bestScore = -Infinity;
      let bestCandidates = [];

      for (const move of legalMoves) {
        const undoMove = applySearchMove(move);
        const opponentMoves = getAllLegalMoves(opponentColor);
        let moveScore;

        if (opponentMoves.length === 0) {
          moveScore = isKingInCheck(opponentColor, boardState) ? 100000 : 0;
        } else {
          moveScore = Infinity;
          for (const reply of opponentMoves) {
            const undoReply = applySearchMove(reply);
            let replyScore = evaluateSearchPosition(color);
            if (isKingInCheck(color, boardState) && getAllLegalMoves(color).length === 0) {
              replyScore = -100000;
            }
            undoReply();

            if (replyScore < moveScore) moveScore = replyScore;
            if (moveScore <= bestScore) break;
          }
        }

        undoMove();
        if (moveScore > bestScore + 0.1) {
          bestScore = moveScore;
          bestCandidates = [move];
        } else if (Math.abs(moveScore - bestScore) <= 0.1) {
          bestCandidates.push(move);
        }
      }

      return bestCandidates[Math.floor(Math.random() * bestCandidates.length)] || legalMoves[0];
    }

    function orderSearchMoves(moves) {
      return moves.sort((a, b) => {
        const scoreMove = (move) => {
          const piece = boardState[move.fromR][move.fromC];
          const target = move.enPassant ? boardState[move.capturedR]?.[move.capturedC] : boardState[move.toR][move.toC];
          let score = target ? 10 * PIECE_VALUES[target.type] - PIECE_VALUES[piece.type] : 0;
          if (piece.type === 'pawn' && (move.toR === 0 || move.toR === 7)) score += PIECE_VALUES.queen;
          if (move.castle) score += 25;
          return score;
        };
        return scoreMove(b) - scoreMove(a);
      });
    }

    function searchHardPosition(colorToMove, aiColor, depth, alpha, beta, ply) {
      const legalMoves = getAllLegalMoves(colorToMove);
      if (legalMoves.length === 0) {
        if (!isKingInCheck(colorToMove, boardState)) return 0;
        return colorToMove === aiColor ? -100000 + ply : 100000 - ply;
      }
      if (depth === 0) return evaluateSearchPosition(aiColor);

      const maximizing = colorToMove === aiColor;
      let bestScore = maximizing ? -Infinity : Infinity;
      const nextColor = colorToMove === 'w' ? 'b' : 'w';

      for (const move of orderSearchMoves(legalMoves)) {
        const undoMove = applySearchMove(move);
        const score = searchHardPosition(nextColor, aiColor, depth - 1, alpha, beta, ply + 1);
        undoMove();

        if (maximizing) {
          bestScore = Math.max(bestScore, score);
          alpha = Math.max(alpha, bestScore);
        } else {
          bestScore = Math.min(bestScore, score);
          beta = Math.min(beta, bestScore);
        }
        if (beta <= alpha) break;
      }

      return bestScore;
    }

    function getLegalCaptureMoves(color) {
      const all = [];
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const piece = boardState[r][c];
          if (!piece || piece.color !== color) continue;
          const pseudo = getPseudoMovesForPiece(r, c, boardState, enPassantTarget);
          for (const m of pseudo) {
            const isPromo = piece.type === 'pawn' && (m.r === 0 || m.r === 7);
            if (!m.capture && !m.enPassant && !isPromo) continue;
            const savedTarget = boardState[m.r][m.c];
            const savedEpPawn = m.enPassant ? boardState[m.capturedR]?.[m.capturedC] : null;
            boardState[m.r][m.c] = piece;
            boardState[r][c] = null;
            if (m.enPassant) {
              boardState[m.capturedR][m.capturedC] = null;
            }
            const inCheck = isKingInCheck(piece.color, boardState);
            boardState[r][c] = piece;
            boardState[m.r][m.c] = savedTarget;
            if (m.enPassant) {
              boardState[m.capturedR][m.capturedC] = savedEpPawn;
            }
            if (!inCheck) {
              all.push({
                fromR: r,
                fromC: c,
                toR: m.r,
                toC: m.c,
                capture: m.capture,
                enPassant: Boolean(m.enPassant),
                capturedR: m.capturedR,
                capturedC: m.capturedC,
              });
            }
          }
        }
      }
      return all;
    }

    function quiesceEval(colorToMove, aiColor, alpha, beta, qDepth) {
      const standPat = evaluateSearchPosition(aiColor);
      if (qDepth >= 4) return standPat;
      const maximizing = colorToMove === aiColor;
      if (maximizing) {
        if (standPat >= beta) return beta;
        if (standPat > alpha) alpha = standPat;
      } else {
        if (standPat <= alpha) return alpha;
        if (standPat < beta) beta = standPat;
      }

      const captures = orderSearchMoves(getLegalCaptureMoves(colorToMove));
      if (captures.length === 0) return standPat;

      const nextColor = colorToMove === 'w' ? 'b' : 'w';
      let best = standPat;
      for (const move of captures) {
        const undoMove = applySearchMove(move);
        const score = quiesceEval(nextColor, aiColor, alpha, beta, qDepth + 1);
        undoMove();
        if (maximizing) {
          if (score > best) best = score;
          if (best > alpha) alpha = best;
          if (beta <= alpha) break;
        } else {
          if (score < best) best = score;
          if (best < beta) beta = best;
          if (beta <= alpha) break;
        }
      }
      return best;
    }

    function searchEvalWithQuiescence(colorToMove, aiColor, depth, alpha, beta, ply) {
      const legalMoves = getAllLegalMoves(colorToMove);
      if (legalMoves.length === 0) {
        if (!isKingInCheck(colorToMove, boardState)) return 0;
        return colorToMove === aiColor ? -100000 + ply : 100000 - ply;
      }
      if (depth === 0) return quiesceEval(colorToMove, aiColor, alpha, beta, 0);

      const maximizing = colorToMove === aiColor;
      let bestScore = maximizing ? -Infinity : Infinity;
      const nextColor = colorToMove === 'w' ? 'b' : 'w';

      for (const move of orderSearchMoves(legalMoves)) {
        const undoMove = applySearchMove(move);
        const score = searchEvalWithQuiescence(nextColor, aiColor, depth - 1, alpha, beta, ply + 1);
        undoMove();

        if (maximizing) {
          bestScore = Math.max(bestScore, score);
          alpha = Math.max(alpha, bestScore);
        } else {
          bestScore = Math.min(bestScore, score);
          beta = Math.min(beta, bestScore);
        }
        if (beta <= alpha) break;
      }

      return bestScore;
    }

    function chooseHardAIMove(color) {
      const legalMoves = orderSearchMoves(getAllLegalMoves(color));
      if (legalMoves.length === 0) return null;

      const opponentColor = color === 'w' ? 'b' : 'w';
      let bestScore = -Infinity;
      let alpha = -Infinity;
      const beta = Infinity;
      let bestCandidates = [];

      for (const move of legalMoves) {
        const undoMove = applySearchMove(move);
        const score = searchHardPosition(opponentColor, color, 2, alpha, beta, 1);
        undoMove();

        if (score > bestScore + 0.1) {
          bestScore = score;
          bestCandidates = [move];
        } else if (Math.abs(score - bestScore) <= 0.1) {
          bestCandidates.push(move);
        }
        alpha = Math.max(alpha, bestScore);
      }

      return bestCandidates[Math.floor(Math.random() * bestCandidates.length)] || legalMoves[0];
    }

    function chooseBeginnerAIMove(color) {
      const legalMoves = getAllLegalMoves(color);
      if (legalMoves.length === 0) return null;

      const scored = legalMoves.map((m) => {
        const piece = boardState[m.fromR][m.fromC];
        const target = m.enPassant ? boardState[m.capturedR]?.[m.capturedC] : boardState[m.toR][m.toC];
        let score = target ? PIECE_VALUES[target.type] * 0.85 : 0;
        const centerDist = Math.abs(3.5 - m.toR) + Math.abs(3.5 - m.toC);
        score += (7 - centerDist) * 4;
        score += (Math.random() - 0.5) * 110;
        return { move: m, score };
      });
      scored.sort((a, b) => b.score - a.score);
      const pool = scored.slice(0, Math.min(4, scored.length));
      return pool[Math.floor(Math.random() * pool.length)]?.move || legalMoves[0];
    }

    function normalizeAIDifficulty(difficulty) {
      if (difficulty === 'beginner' || difficulty === 'easy') return 'beginner';
      if (difficulty === 'casual') return 'casual';
      if (difficulty === 'intermediate' || difficulty === 'medium') return 'intermediate';
      if (difficulty === 'advanced') return 'advanced';
      if (difficulty === 'master' || difficulty === 'hard') return 'master';
      return null;
    }

    function chooseSmartAIMove(color) {
      if (aiDifficulty === 'master' || aiDifficulty === 'advanced') return chooseHardAIMove(color);
      if (aiDifficulty === 'intermediate') return chooseMediumAIMove(color);
      if (aiDifficulty === 'casual') return chooseEasyAIMove(color);
      return chooseBeginnerAIMove(color);
    }

    function setAIDifficulty(difficulty) {
      const normalized = normalizeAIDifficulty(difficulty);
      if (!normalized) {
        console.warn(`Unknown AI difficulty: ${difficulty}`);
        return false;
      }
      aiDifficulty = normalized;
      return true;
    }

    let aiSearchEpoch = 0;
    let isSearchingAIMove = false;

    function triggerAIMoveNow() {
      if (gameMode === 'online' || isAnimatingMove || gameOver || isSearchingAIMove) return false;

      if (isAutomatedTest || !stockfishService.isSupportedEnvironment()) {
        const chosen = chooseSmartAIMove(currentTurn);
        if (!chosen) return false;
        return executeChessMove(chosen.fromR, chosen.fromC, chosen.toR, chosen.toC);
      }

      const turnAtStart = currentTurn;
      const searchEpoch = ++aiSearchEpoch;
      isSearchingAIMove = true;
      opponentHologram.setThinking(true);

      stockfishService
        .chooseBotMove(getFen(), activeSceneTheme || 'mentor', aiDifficulty)
        .then((result) => {
          if (
            searchEpoch !== aiSearchEpoch ||
            academyMode ||
            gameMode !== 'single' ||
            isAnimatingMove ||
            gameOver ||
            currentTurn !== turnAtStart
          ) {
            return;
          }

          let chosen = null;
          if (result?.move) {
            const legalForPiece = getLegalMovesForPiece(result.move.fromR, result.move.fromC);
            const matched = legalForPiece.find(
              (m) => m.r === result.move.toR && m.c === result.move.toC
            );
            if (matched) {
              chosen = {
                fromR: result.move.fromR,
                fromC: result.move.fromC,
                toR: result.move.toR,
                toC: result.move.toC,
                promotion: result.move.promotion,
              };
            }
          }

          if (!chosen) {
            chosen = chooseSmartAIMove(turnAtStart);
          }

          if (chosen) {
            executeChessMove(chosen.fromR, chosen.fromC, chosen.toR, chosen.toC, {
              promotion: chosen.promotion,
            });
          }
        })
        .catch(() => {
          if (
            searchEpoch !== aiSearchEpoch ||
            academyMode ||
            gameMode !== 'single' ||
            isAnimatingMove ||
            gameOver ||
            currentTurn !== turnAtStart
          ) {
            return;
          }
          const fallback = chooseSmartAIMove(turnAtStart);
          if (fallback) {
            executeChessMove(fallback.fromR, fallback.fromC, fallback.toR, fallback.toC);
          }
        })
          .finally(() => {
            if (searchEpoch === aiSearchEpoch) {
              isSearchingAIMove = false;
              if (analysisMode || currentTurn === playerColor || gameOver) {
                opponentHologram.setThinking(false);
              }
            }
          });

      return true;
    }

    function maybeScheduleAIMove() {
      if (aiTimer) {
        clearTimeout(aiTimer);
        aiTimer = null;
      }
      if (academyMode || analysisMode || gameOver || isAnimatingMove) return;
      if (gameMode !== 'single' || !aiAutoPlay) return;

      const aiColor = playerColor === 'w' ? 'b' : 'w';
      if (currentTurn === aiColor) {
        opponentHologram.setThinking(true);
        aiTimer = setTimeout(() => {
          aiTimer = null;
          if (
            !academyMode &&
            gameMode === 'single' &&
            currentTurn === aiColor &&
            !isAnimatingMove &&
            !gameOver
          ) {
            triggerAIMoveNow();
          }
        }, 540);
      } else {
        opponentHologram.setThinking(false);
      }
    }

    function completeCurrentMoveImmediately() {
      let safety = 0;
      while (activeMoveTweens.length > 0 && safety < 200) {
        safety++;
        for (let i = activeMoveTweens.length - 1; i >= 0; i--) {
          const done = activeMoveTweens[i](0.05);
          if (done) activeMoveTweens.splice(i, 1);
        }
      }
    }

    function undoPlayerMove() {
      if (academyMode || gameMode === 'online' || isAnimatingMove) return false;
      aiSearchEpoch += 1;
      isSearchingAIMove = false;
      stockfishService.cancelPending();
      clearHintHighlight();
      if (aiTimer) {
        clearTimeout(aiTimer);
        aiTimer = null;
      }
      if (moveHistory.length === 0) return false;

      // In single player against AI:
      // If it's player's turn, both player and AI have moved, so undo 2 half-moves (AI's move + Player's move)
      // so it becomes the player's turn again.
      // If it's AI's turn (e.g. before AI replied), undo 1 half-move.
      if (gameMode === 'single' && !analysisMode) {
        if (currentTurn === playerColor && moveHistory.length >= 2) {
          moveHistory.pop(); // Remove AI move
          const playerMoveEntry = moveHistory.pop(); // Remove player move
          restoreBoardSnapshot(playerMoveEntry.snapshot);
        } else {
          const entry = moveHistory.pop();
          restoreBoardSnapshot(entry.snapshot);
        }
      } else {
        const entry = moveHistory.pop();
        restoreBoardSnapshot(entry.snapshot);
      }

      opponentHologram.setThinking(false);
      opponentHologram.triggerReaction('undo');

      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(
          new CustomEvent('wizardchess:undo', {
            detail: {
              remainingMoves: moveHistory.length,
              currentTurn,
              playerColor,
              fen: getFen(),
            },
          })
        );
      }
      return true;
    }

    // =========================================================================
    // Feature 1: Toggle All On-Screen UI Off/On for Clean Cinematic Recording
    // =========================================================================
    function toggleUI(forceHidden) {
      const shouldHide =
        typeof forceHidden === 'boolean'
          ? forceHidden
          : !document.body.classList.contains('cinematic-ui-hidden');
      document.body.classList.toggle('cinematic-ui-hidden', shouldHide);
      const btnHide = document.getElementById('btn-hide-ui');
      if (btnHide) {
        btnHide.textContent = shouldHide ? '👁 Prikaži [H]' : '👁 Sakrij [H]';
      }
      return shouldHide;
    }

    // =========================================================================
    // Feature 4: Video-Game Style WASD + R/F Translation & Arrow-Key Rotation
    // with Configurable Speed & Smooth Ease-In / Ease-Out
    // =========================================================================
    const heldCameraKeys = new Set();
    const CAM_MOVE_KEY_CODES = new Set([
      'KeyW',
      'KeyA',
      'KeyS',
      'KeyD',
      'KeyR',
      'KeyF',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight'
    ]);
    let cameraKeySpeedPct = 35;
    let cameraRotSpeedPct = 35;
    const keyMoveVelocity = new THREE.Vector3(0, 0, 0);
    const keyRotVelocity = { yaw: 0, pitch: 0 };

    function setCameraKeySpeedPercent(pct) {
      cameraKeySpeedPct = Math.max(1, Math.min(200, Math.round(Number(pct) || 10)));
      return cameraKeySpeedPct;
    }

    function setCameraRotSpeedPercent(pct) {
      cameraRotSpeedPct = Math.max(1, Math.min(200, Math.round(Number(pct) || 10)));
      return cameraRotSpeedPct;
    }

    function isTypingInInput(el) {
      if (!el) return false;
      const tag = (el.tagName || '').toUpperCase();
      if (tag === 'TEXTAREA' || el.isContentEditable) return true;
      if (tag === 'INPUT') {
        const type = (el.type || '').toLowerCase();
        return type !== 'range' && type !== 'checkbox' && type !== 'button';
      }
      return false;
    }

    window.addEventListener('keydown', (e) => {
      if (isTypingInInput(document.activeElement)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (CAM_MOVE_KEY_CODES.has(e.code)) {
        e.preventDefault();
        heldCameraKeys.add(e.code);
        return;
      }

      if (e.code === 'KeyH') {
        e.preventDefault();
        toggleUI();
      }
    });

    window.addEventListener('keyup', (e) => {
      if (CAM_MOVE_KEY_CODES.has(e.code)) {
        heldCameraKeys.delete(e.code);
      }
    });

    window.addEventListener('blur', () => {
      heldCameraKeys.clear();
    });

    // =========================================================================
    // Feature 7: Checkmate Rigged King Fall-Over Animation & Cathedral Overlay
    // =========================================================================
    function spawnKingFallImpact(worldPos, color) {
      const mat = color === 'w' ? whitePieceMat : blackPieceMat;
      for (let i = 0; i < 18; i++) {
        const sz = 0.015 + Math.random() * 0.028;
        const geo = new THREE.DodecahedronGeometry(sz, 0);
        const frag = new THREE.Mesh(geo, mat);
        frag.position.set(
          worldPos.x + (Math.random() - 0.5) * 0.14,
          BOARD_SURFACE_Y + 0.04 + Math.random() * 0.10,
          worldPos.z + (Math.random() - 0.5) * 0.14
        );
        frag.castShadow = true;
        scene.add(frag);
        shatterDebris.push({
          mesh: frag,
          vel: new THREE.Vector3(
            (Math.random() - 0.5) * 1.45,
            0.65 + Math.random() * 1.25,
            (Math.random() - 0.5) * 1.45
          ),
          rotVel: new THREE.Vector3(
            Math.random() * 8,
            Math.random() * 8,
            Math.random() * 8
          ),
          life: 1.65
        });
      }
      impactFlashLight.position.set(worldPos.x, BOARD_SURFACE_Y + 0.35, worldPos.z);
      impactFlashLight.intensity = 6.2;
    }

    function showCheckmateBanner(winnerColor, defeatedColor) {
      const overlay = document.getElementById('checkmate-overlay');
      const crownEl = document.getElementById('checkmate-crown');
      const titleEl = document.getElementById('checkmate-title');
      const subEl = document.getElementById('checkmate-subtitle');

      const winnerName = winnerColor === 'w' ? 'Beli' : 'Crni';
      const defeatedName = defeatedColor === 'w' ? 'beli' : 'crni';

      const replayBtn = document.getElementById('btn-checkmate-replay');
      const newGameBtn = document.getElementById('btn-checkmate-newgame');
      if (replayBtn) replayBtn.style.display = 'inline-flex';
      if (newGameBtn) newGameBtn.textContent = gameMode === 'online' ? 'Traži revanš' : 'Nova partija';
      if (crownEl) crownEl.textContent = winnerColor === 'w' ? '♔' : '♚';
      if (titleEl) titleEl.textContent = 'Šah-mat';
      if (subEl) {
        subEl.textContent = `${winnerName} trijumfuje • Pao je ${defeatedName} kralj`;
      }
      if (overlay) {
        overlay.classList.add('visible');
      }
      checkmateState.bannerVisible = true;
    }

    function triggerCheckmateSequence(defeatedColor = currentTurn, winnerColor = null) {
      const actualWinner = winnerColor || (defeatedColor === 'w' ? 'b' : 'w');

      // Find the defeated King on the board
      let kingPiece = null;
      let kingR = -1;
      let kingC = -1;
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const p = boardState[r][c];
          if (p && p.type === 'king' && p.color === defeatedColor) {
            kingPiece = p;
            kingR = r;
            kingC = c;
            break;
          }
        }
      }

      checkmateState.active = true;
      checkmateState.defeatedColor = defeatedColor;
      checkmateState.winnerColor = actualWinner;
      checkmateState.kingFallAngleDeg = 0;
      checkmateState.phase = 'stagger';

      if (!kingPiece || !kingPiece.mesh) {
        showCheckmateBanner(actualWinner, defeatedColor);
        return false;
      }

      // Find the checkmating attacker piece so the King falls away from the blow or into the clearest open square
      let attackerPos = null;
      if (moveHistory.length > 0) {
        const lastMv = moveHistory[moveHistory.length - 1].move;
        if (lastMv) {
          attackerPos = boardToWorld(lastMv.toR, lastMv.toC);
        }
      }
      if (!attackerPos) {
        for (let r = 0; r < 8; r++) {
          for (let c = 0; c < 8; c++) {
            const p = boardState[r][c];
            if (p && p.color === actualWinner) {
              const moves = getPseudoMovesForPiece(r, c, boardState);
              if (moves.some((m) => m.r === kingR && m.c === kingC)) {
                attackerPos = boardToWorld(r, c);
                break;
              }
            }
          }
        }
      }

      const homePos = boardToWorld(kingR, kingC);
      const forwardDirZ = defeatedColor === 'b' ? 1 : -1;

      // Evaluate 16 candidate fall directions around the King to pick the clearest open path on the board
      let bestDirX = 0.24;
      let bestDirZ = forwardDirZ * 0.97;
      let bestScore = -Infinity;

      const awayFromAttacker = attackerPos
        ? new THREE.Vector2(homePos.x - attackerPos.x, homePos.z - attackerPos.z).normalize()
        : new THREE.Vector2(0.25, forwardDirZ).normalize();

      for (let i = 0; i < 16; i++) {
        const ang = (i / 16) * Math.PI * 2;
        const dx = Math.cos(ang);
        const dz = Math.sin(ang);

        // Check where the King's crown (0.50m from base) lands in board coordinates
        const tipWorldX = homePos.x + dx * 0.44;
        const tipWorldZ = homePos.z + dz * 0.44;
        const tipC = Math.round(tipWorldX / BOARD_SQ_SIZE + 3.5);
        const tipR = Math.round(tipWorldZ / BOARD_SQ_SIZE + 3.5);

        let score = 0;
        // Prefer staying inside the 8x8 board surface
        if (tipR >= 0 && tipR < 8 && tipC >= 0 && tipC < 8) {
          score += 40;
          const occ = boardState[tipR]?.[tipC];
          if (!occ) {
            score += 65; // Open square for the fallen King's body & crown!
          } else if (occ !== kingPiece) {
            score -= 50;
          }
        } else {
          score -= 35;
        }

        // Prefer falling away from the attacker's blow or forward-diagonally toward the center
        score += (dx * awayFromAttacker.x + dz * awayFromAttacker.y) * 18;
        score += dz * forwardDirZ * 14;

        if (score > bestScore) {
          bestScore = score;
          bestDirX = dx;
          bestDirZ = dz;
        }
      }

      const fallLen = Math.hypot(bestDirX, bestDirZ) || 1;
      const fallDirX = bestDirX / fallLen;
      const fallDirZ = bestDirZ / fallLen;

      // Highlight the defeated King's square with a crimson-and-gold Checkmate ring
      clearSquareHighlights();
      const outerRingGeo = new THREE.RingGeometry(0.135, 0.175, 36);
      outerRingGeo.rotateX(-Math.PI / 2);
      const outerRingMat = new THREE.MeshBasicMaterial({ color: 0xe63946, side: THREE.DoubleSide });
      const outerRing = new THREE.Mesh(outerRingGeo, outerRingMat);
      outerRing.position.set(homePos.x, BOARD_SURFACE_Y + 0.012, homePos.z);
      squareHighlightsGroup.add(outerRing);

      const innerRingGeo = new THREE.RingGeometry(0.10, 0.125, 36);
      innerRingGeo.rotateX(-Math.PI / 2);
      const innerRingMat = new THREE.MeshBasicMaterial({ color: 0xf5d76e, side: THREE.DoubleSide });
      const innerRing = new THREE.Mesh(innerRingGeo, innerRingMat);
      innerRing.position.set(homePos.x, BOARD_SURFACE_Y + 0.014, homePos.z);
      squareHighlightsGroup.add(innerRing);

      // Pause the King's idle mixer so its stone statue mesh pivots cleanly as a rigid monument
      if (kingPiece.currentAction) {
        kingPiece.currentAction.paused = true;
      }

      // Face the King toward the checkmating attacker (or forward) before toppling
      const baseYaw = attackerPos
        ? Math.atan2(attackerPos.x - homePos.x, attackerPos.z - homePos.z)
        : (defeatedColor === 'w' ? Math.PI : 0);
      const qBaseFacing = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), baseYaw);
      // Right-handed horizontal axis perpendicular to fallDir so +angle pitches the King's crown toward (fallDirX, 0, fallDirZ)
      const tiltAxis = new THREE.Vector3(fallDirZ, 0, -fallDirX).normalize();
      const qTilt = new THREE.Quaternion();

      // Smoothly frame the checkmate on the board if the user isn't manually flying the camera with WASD
      if (heldCameraKeys.size === 0) {
        const camSideX = homePos.x >= 0 ? -1.35 : 1.35;
        const camSideZ = homePos.z + forwardDirZ * 1.45;
        smoothCameraTo(
          new THREE.Vector3(homePos.x + camSideX, BOARD_SURFACE_Y + 1.15, camSideZ),
          new THREE.Vector3(
            homePos.x + fallDirX * 0.22,
            BOARD_SURFACE_Y + 0.18,
            homePos.z + fallDirZ * 0.22
          ),
          0.95
        );
      }

      const RIM_RADIUS = 0.135;    // Pedestal bottom rim radius so the lower edge stays grounded on the board
      const MAX_FALL_RAD = 1.50;   // 86 degrees: King lies fallen on its side across the board tiles
      const tStagger = 0.36;
      const tImpact = 1.12;
      const tTotal = 1.82;

      let elapsed = 0;
      let impactTriggered = false;
      let bannerShown = false;

      function applyKingTopplePose(thetaRad, shudderRoll = 0) {
        const clampedTheta = Math.max(-0.15, Math.min(1.55, thetaRad));
        checkmateState.kingFallAngleDeg = Number(((clampedTheta * 180) / Math.PI).toFixed(1));

        const px = homePos.x + fallDirX * RIM_RADIUS * (1 - Math.cos(clampedTheta));
        const py = BOARD_SURFACE_Y + RIM_RADIUS * Math.sin(Math.max(0, clampedTheta));
        const pz = homePos.z + fallDirZ * RIM_RADIUS * (1 - Math.cos(clampedTheta));
        kingPiece.mesh.position.set(px, py, pz);

        qTilt.setFromAxisAngle(tiltAxis, clampedTheta);
        if (Math.abs(shudderRoll) > 1e-4) {
          const qShudder = new THREE.Quaternion().setFromAxisAngle(
            new THREE.Vector3(fallDirX, 0, fallDirZ),
            shudderRoll
          );
          qTilt.multiply(qShudder);
        }
        kingPiece.mesh.quaternion.copy(qTilt).multiply(qBaseFacing);
      }

      function stepKingFall(dt) {
        if (!checkmateState.active || !kingPiece.mesh) return true;
        elapsed += dt;

        if (!bannerShown && elapsed >= 0.48) {
          bannerShown = true;
          showCheckmateBanner(actualWinner, defeatedColor);
        }

        if (elapsed <= tStagger) {
          // Phase 1: Royal Stagger & Tremor as the checkmate blow echoes through the King statue
          checkmateState.phase = 'stagger';
          const u = elapsed / tStagger;
          const shudder = Math.sin(u * Math.PI * 6) * 0.065 * (1 - u * 0.3);
          const initialLean = u * u * 0.12;
          applyKingTopplePose(initialLean, shudder);
        } else if (elapsed <= tImpact) {
          // Phase 2: Accelerating Gravity Topple around the stone pedestal rim (0.12 rad -> 1.50 rad = 86 deg)
          checkmateState.phase = 'topple';
          const u = Math.min(1, (elapsed - tStagger) / (tImpact - tStagger));
          const gravCurve = Math.pow(u, 2.25);
          const theta = 0.12 + (MAX_FALL_RAD - 0.12) * gravCurve;
          applyKingTopplePose(theta, 0);
        } else {
          // Phase 3: Heavy Stone Impact, Crown Shard Burst & Damped Restitution Bounce
          checkmateState.phase = 'impact';
          if (!impactTriggered) {
            impactTriggered = true;
            const crownImpactPos = new THREE.Vector3(
              homePos.x + fallDirX * 0.45,
              BOARD_SURFACE_Y,
              homePos.z + fallDirZ * 0.45
            );
            spawnKingFallImpact(crownImpactPos, defeatedColor);
          }

          const uBounce = Math.min(1, (elapsed - tImpact) / (tTotal - tImpact));
          const bounceAmp = 0.13 * Math.pow(1 - uBounce, 1.85);
          const theta = MAX_FALL_RAD - Math.abs(Math.sin(uBounce * Math.PI * 2.0)) * bounceAmp;
          applyKingTopplePose(theta, 0);

          // Subtle damped camera tremor when the heavy stone King crashes onto the altar board
          if (elapsed <= tImpact + 0.28) {
            const sProg = (elapsed - tImpact) / 0.28;
            const decay = (1 - sProg) * (1 - sProg);
            camera.position.y += Math.cos(sProg * Math.PI * 8) * 0.022 * decay;
          }
        }

        if (elapsed >= tTotal) {
          applyKingTopplePose(MAX_FALL_RAD, 0);
          checkmateState.phase = 'fallen';
          if (!bannerShown) {
            showCheckmateBanner(actualWinner, defeatedColor);
          }
          return true;
        }
        return false;
      }

      activeMoveTweens.push(stepKingFall);
      return true;
    }

    // =========================================================================
    // UI & Turn Status Updates
    // =========================================================================
    function updateTurnUI() {
      const turnDot = document.getElementById('turn-dot');
      const turnText = document.getElementById('turn-text');
      const modeBadge = document.getElementById('mode-badge');
      const btnAiMove = document.getElementById('btn-ai-move');
      const btnSideToggle = document.getElementById('btn-side-toggle');
      const capturedTray = document.getElementById('captured-tray');

      if (turnDot) {
        turnDot.className = 'turn-dot' + (currentTurn === 'b' ? ' black' : '');
      }

      const legalMoves = getAllLegalMoves(currentTurn);
      const inCheck = isKingInCheck(currentTurn, boardState);

      if (legalMoves.length === 0) {
        gameOver = true;
        if (inCheck) {
          drawReason = null;
          const winnerLabel = currentTurn === 'w' ? 'Crni' : 'Beli';
          if (turnText) {
            turnText.textContent = academyMode
              ? (academyTutorialMode ? 'Tutorijal završen' : academyTacticsMode ? 'Taktička arena završena' : 'Zagonetka završena')
              : `Šah-mat — ${winnerLabel} pobeđuje`;
          }
          if (!academyMode && !is2DModeActive && !checkmateState.active) {
            triggerCheckmateSequence(currentTurn, currentTurn === 'w' ? 'b' : 'w');
          }
        } else {
          drawReason = 'stalemate';
          if (turnText) {
            turnText.textContent = academyMode ? 'Pozicija je remi' : 'Pat — Remi';
          }
        }
      } else if (!academyMode && drawReason === 'repetition') {
        gameOver = true;
        if (turnText) turnText.textContent = 'Remi — Trostruko ponavljanje';
      } else if (!academyMode && drawReason === 'fifty-move') {
        gameOver = true;
        if (turnText) turnText.textContent = 'Remi — Pravilo 50 poteza';
      } else if (!academyMode && drawReason === 'draw_agreed') {
        gameOver = true;
        if (turnText) turnText.textContent = 'Dogovoreni remi';
      } else {
        const turnLabel = currentTurn === 'w' ? 'Beli na potezu' : 'Crni na potezu';
        const aiColor = playerColor === 'w' ? 'b' : 'w';
        const isAiTurn = !academyMode && !analysisMode && gameMode === 'single' && currentTurn === aiColor;
        if (turnText) {
          if (gameMode === 'online' && !academyMode) {
            const isYourTurn = currentTurn === playerColor;
            turnText.textContent = isYourTurn
              ? (inCheck ? 'Tvoj potez (Šah!)' : 'Tvoj potez')
              : (inCheck ? 'Protivnik na potezu (Šah!)' : 'Protivnik na potezu');
          } else if (inCheck) {
            turnText.textContent = `${turnLabel} (Šah!)`;
          } else if (isAiTurn) {
            turnText.textContent = `${turnLabel} (AI)...`;
          } else {
            turnText.textContent = turnLabel;
          }
        }
      }

      if (modeBadge) {
        if (academyMode) {
          modeBadge.textContent = academyTutorialMode
            ? 'Akademija · 3D Tutorijal'
            : academyTacticsMode
              ? 'Akademija · Taktička arena'
              : 'Akademija';
        } else if (gameMode === 'online') {
          modeBadge.textContent = `Online Duel • ${playerColor === 'w' ? 'Beli' : 'Crni'}`;
        } else if (analysisMode) {
          modeBadge.textContent = '🔬 Analiza (2 strane)';
        } else {
          modeBadge.textContent = `Igraš kao ${playerColor === 'w' ? 'beli' : 'crni'}`;
        }
      }
      if (btnAiMove) {
        btnAiMove.style.display = gameMode === 'online' ? 'none' : 'inline-flex';
      }
      if (btnSideToggle) {
        btnSideToggle.style.display = gameMode === 'online' ? 'none' : 'inline-flex';
        btnSideToggle.textContent = playerColor === 'w' ? '⮂ Igraj crnim' : '⮂ Igraj belim';
      }

      if (capturedTray) {
        if (capturedByWhite > 0 || capturedByBlack > 0) {
          capturedTray.textContent = `Osvojeno — Beli: ${capturedByWhite} | Crni: ${capturedByBlack}`;
        } else {
          capturedTray.textContent = '';
        }
      }
    }

    // =========================================================================
    // Raycasting & Board Interaction
    // =========================================================================
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };

    renderer.domElement.addEventListener('pointerdown', (e) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    });

    renderer.domElement.addEventListener('pointerup', (e) => {
      const moveDist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (moveDist > 6) return;
      if (isAnimatingMove || gameOver || is2DModeActive || academyTutorialMode) return;

      // Only allow moving the player's own side in single-player/online games (unlocked in Academy & Analysis)
      if (!academyMode && !analysisMode && currentTurn !== playerColor) return;

      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(pointer, camera);

      const pieceMeshes = [];
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          if (boardState[r][c] && boardState[r][c].mesh) {
            pieceMeshes.push(boardState[r][c].mesh);
          }
        }
      }

      const hits = raycaster.intersectObjects([...pieceMeshes, ...boardSquareMeshes], true);
      if (hits.length === 0) {
        clearSquareHighlights();
        selectedSquare = null;
        validMoves = [];
        return;
      }

      let clickedR = -1;
      let clickedC = -1;
      let obj = hits[0].object;
      while (obj) {
        if (obj.userData && obj.userData.piece) {
          clickedR = obj.userData.piece.r;
          clickedC = obj.userData.piece.c;
          break;
        }
        if (obj.userData && obj.userData.isSquare) {
          clickedR = obj.userData.r;
          clickedC = obj.userData.c;
          break;
        }
        obj = obj.parent;
      }

      if (clickedR === -1) return;

      if (selectedSquare) {
        const move = validMoves.find(
          (m) =>
            (m.r === clickedR && m.c === clickedC) ||
            (m.castle && m.r === clickedR && m.rookFromC === clickedC)
        );
        if (move) {
          const movingPiece = boardState[selectedSquare.r]?.[selectedSquare.c];
          if ((!academyMode || academyTacticsMode) && movingPiece?.type === 'pawn' && (move.r === 0 || move.r === 7)) {
            const promoReq = {
              fromR: selectedSquare.r,
              fromC: selectedSquare.c,
              toR: move.r,
              toC: move.c,
              color: movingPiece.color
            };
            clearSquareHighlights();
            selectedSquare = null;
            validMoves = [];
            window.dispatchEvent(
              new CustomEvent('wizardchess:promotion-request', { detail: promoReq })
            );
            return;
          }
          executeChessMove(selectedSquare.r, selectedSquare.c, move.r, move.c);
          return;
        }
      }

      const clickedPiece = boardState[clickedR][clickedC];
      if (clickedPiece && clickedPiece.color === currentTurn) {
        selectedSquare = { r: clickedR, c: clickedC };
        validMoves = getLegalMovesForPiece(clickedR, clickedC);
        showSquareHighlights(clickedR, clickedC, validMoves);
      } else {
        clearSquareHighlights();
        selectedSquare = null;
        validMoves = [];
      }
    });

    // =========================================================================
    // Camera Presets & HUD Controls
    // =========================================================================
    const camButtons = [
      'btn-camera-view',
      'btn-cam-player',
      'btn-cam-top',
      'btn-cam-side',
      'btn-cam-wide'
    ];

    function setActiveCamButton(activeId) {
      for (const id of camButtons) {
        const el = document.getElementById(id);
        if (el) {
          const isPrimaryView = activeId === 'btn-cam-player' || activeId === 'btn-cam-top';
          el.classList.toggle('active', id === activeId || (id === 'btn-camera-view' && isPrimaryView));
        }
      }
    }

    let playerCamSide = 'w';     // toggles 'w' (White) <-> 'b' (Black) on repeat click of Player Cam
    let overheadCamSide = 'w';   // toggles 'w' (White) <-> 'b' (Black) on repeat click of Overhead
    let primaryCameraView = 'player';
    let sideCamSide = 'east';    // toggles 'east' (+X) <-> 'west' (-X) on repeat click of Side
    let cathedralWideSide = 'north'; // toggles 'north' (Rose Window) <-> 'south' (Narthex Triptych) on repeat click of Cathedral

    function notifyPrimaryCameraView() {
      window.dispatchEvent(
        new CustomEvent('wizardchess:cameraview', { detail: { view: primaryCameraView } })
      );
    }

    function setCameraPose(posArr, targetArr) {
      activeCamTransition = null;
      if (Array.isArray(posArr) && posArr.length === 3) {
        camera.position.set(posArr[0], posArr[1], posArr[2]);
      }
      if (Array.isArray(targetArr) && targetArr.length === 3) {
        orbitControls.target.set(targetArr[0], targetArr[1], targetArr[2]);
      }
      enforceCathedralBoundsAndSolidColumns(null, camera.position, orbitControls.target);
      flushOrbitControlsDamping();
    }

    function setCameraPreset(preset) {
      if (preset === 'player') {
        const wasPlayerActive = primaryCameraView === 'player';
        if (wasPlayerActive) {
          playerCamSide = playerCamSide === 'w' ? 'b' : 'w';
        } else {
          playerCamSide = playerColor === 'b' ? 'b' : 'w';
        }
        primaryCameraView = 'player';
        opponentHologram.setCameraView('player');
        setActiveCamButton('btn-camera-view');
        notifyPrimaryCameraView();
        setCameraForSide(playerCamSide, false);
      } else if (preset === 'top') {
        const wasTopActive = primaryCameraView === 'top';
        if (wasTopActive) {
          overheadCamSide = overheadCamSide === 'w' ? 'b' : 'w';
        } else {
          overheadCamSide = playerColor === 'b' ? 'b' : 'w';
        }
        primaryCameraView = 'top';
        opponentHologram.setCameraView('top');
        setActiveCamButton('btn-camera-view');
        notifyPrimaryCameraView();
        const zSign = overheadCamSide === 'b' ? -1 : 1;
        smoothCameraTo(new THREE.Vector3(0, 6.85, zSign * 3.65), new THREE.Vector3(0, 0.78, 0), 0.75);
      } else if (preset === 'side') {
        const wasSideActive = document.getElementById('btn-cam-side')?.classList.contains('active');
        if (wasSideActive) {
          sideCamSide = sideCamSide === 'east' ? 'west' : 'east';
        } else {
          sideCamSide = 'east';
        }
        setActiveCamButton('btn-cam-side');
        const xSign = sideCamSide === 'west' ? -1 : 1;
        smoothCameraTo(new THREE.Vector3(xSign * 2.85, 1.85, 0), new THREE.Vector3(0, 0.84, 0), 0.75);
      } else if (preset === 'wide') {
        const wasWideActive = document.getElementById('btn-cam-wide')?.classList.contains('active');
        if (wasWideActive) {
          cathedralWideSide = cathedralWideSide === 'north' ? 'south' : 'north';
        } else {
          cathedralWideSide = playerColor === 'b' ? 'south' : 'north';
        }
        setActiveCamButton('btn-cam-wide');
        if (cathedralWideSide === 'south') {
          // Black's wide Cathedral perspective looking South toward the Narthex Triptych (chessboard centered in frame)
          smoothCameraTo(new THREE.Vector3(0, 2.55, -6.65), new THREE.Vector3(0, 1.95, 2.50), 0.85);
        } else {
          // White's wide Cathedral perspective looking North toward the Rose Window (chessboard centered in frame)
          smoothCameraTo(new THREE.Vector3(0, 2.55, 6.65), new THREE.Vector3(0, 1.95, -2.50), 0.85);
        }
      } else if (preset === 'white_backdrop') {
        smoothCameraTo(new THREE.Vector3(0, 2.35, -3.10), new THREE.Vector3(0, 2.20, 8.50), 0.85);
      } else if (preset === 'vaults') {
        smoothCameraTo(new THREE.Vector3(-1.60, 2.65, 3.20), new THREE.Vector3(2.20, 7.60, -9.50), 0.85);
      } else if (preset === 'side_windows') {
        smoothCameraTo(new THREE.Vector3(-1.40, 2.30, 0.60), new THREE.Vector3(5.20, 4.10, -5.80), 0.85);
      } else if (preset === 'back_windows') {
        smoothCameraTo(new THREE.Vector3(0, 3.40, -7.80), new THREE.Vector3(0, 4.60, -18.10), 0.85);
      } else if (preset === 'rear_windows') {
        smoothCameraTo(new THREE.Vector3(0, 3.40, 7.80), new THREE.Vector3(0, 4.60, 18.10), 0.85);
      }
    }

    document.getElementById('btn-cam-player')?.addEventListener('click', () => setCameraPreset('player'));
    document.getElementById('btn-cam-top')?.addEventListener('click', () => setCameraPreset('top'));
    document.getElementById('btn-cam-side')?.addEventListener('click', () => setCameraPreset('side'));
    document.getElementById('btn-cam-wide')?.addEventListener('click', () => setCameraPreset('wide'));
    document.getElementById('btn-hide-ui')?.addEventListener('click', () => toggleUI());

    function toggleSide() {
      if (academyMode || gameMode === 'online') return false;
      playerColor = playerColor === 'w' ? 'b' : 'w';
      if (analysisMode) {
        playerCamSide = playerColor;
        primaryCameraView = 'player';
        setActiveCamButton('btn-camera-view');
        notifyPrimaryCameraView();
        setCameraForSide(playerColor, false);
        updateTurnUI();
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
          window.dispatchEvent(
            new CustomEvent('wizardchess:side-changed', {
              detail: { playerColor },
            })
          );
        }
        return true;
      }
      resetChessBoard(true);
      return true;
    }

    function set2DModeActive(active) {
      const next = Boolean(active);
      if (next && isAnimatingMove) {
        completeCurrentMoveImmediately();
      }
      is2DModeActive = next;
      syncOpponentHologramVisibility();
      if (!is2DModeActive) {
        renderer.shadowMap.needsUpdate = true;
      }
      return is2DModeActive;
    }

    document.getElementById('btn-ai-move')?.addEventListener('click', () => {
      triggerAIMoveNow();
    });

    document.getElementById('btn-side-toggle')?.addEventListener('click', () => {
      toggleSide();
    });

    document.getElementById('btn-reset')?.addEventListener('click', () => {
      resetChessBoard(true);
    });

    document.getElementById('btn-checkmate-replay')?.addEventListener('click', () => {
      const defCol = checkmateState.defeatedColor || currentTurn;
      const winCol = checkmateState.winnerColor || (defCol === 'w' ? 'b' : 'w');
      triggerCheckmateSequence(defCol, winCol);
    });
    document.getElementById('btn-checkmate-newgame')?.addEventListener('click', () => {
      if (gameMode === 'online') {
        window.dispatchEvent(new CustomEvent('wizardchess:online-rematch-request'));
        return;
      }
      resetChessBoard(true);
    });
    document.getElementById('btn-checkmate-dismiss')?.addEventListener('click', () => {
      const overlay = document.getElementById('checkmate-overlay');
      if (overlay) overlay.classList.remove('visible');
      checkmateState.bannerVisible = false;
    });

    // =========================================================================
    // Programmatic API for Automated Verification & Camera Inspection
    // =========================================================================
    window.wizardChess = {
      setSceneTheme,
      setAmbienceMode,
      getAmbienceMode,
      setPieceSet,
      setAIDifficulty,
      setAnalysisMode,
      isAnalysisMode: () => analysisMode,
      loadCustomFenPosition,
      set2DModeActive,
      toggleSide,
      setCameraPreset,
      setCameraPose,
      setCameraLook: setCameraPose,
      setCameraKeySpeedPercent,
      setCameraRotSpeedPercent,
      setWallStoneLook,
      nextWallStoneLook,
      prevWallStoneLook,
      setFloorStoneLook,
      nextFloorStoneLook,
      prevFloorStoneLook,
      WALL_STONE_LOOKS,
      FLOOR_STONE_LOOKS,
      holdCameraKey: (code, down = true) => {
        if (down) heldCameraKeys.add(code);
        else heldCameraKeys.delete(code);
      },
      executeChessMove,
      triggerAIMoveNow,
      resetChessBoard,
      enterAcademy,
      setAcademyPosition,
      setAcademyFenPosition,
      enterAcademyTutorial,
      enterTacticsPuzzle,
      setTacticsFenPosition,
      executeTutorialMove,
      executeTacticsMove,
      takeOverAcademyGame,
      exitAcademy,
      undoPlayerMove,
      enterOnlineMode,
      syncOnlineSnapshot,
      applyOnlineMove,
      endOnlineMatch,
      exitOnlineMode,
      getGameMode: () => gameMode,
      getBoardState: () => {
        return boardState.map((row) =>
          row.map((cell) => (cell ? { type: cell.type, color: cell.color } : null))
        );
      },
      getLegalMovesForPiece: (r, c) => getLegalMovesForPiece(r, c),
      getOpponentHologramState: () => opponentHologram.getState(),
      getPlayerColor: () => playerColor,
      getCurrentTurn: () => currentTurn,
      getLastMove: () => moveHistory[moveHistory.length - 1]?.move || null,
      getDrawReason: () => drawReason,
      isKingInCheck: (color) => isKingInCheck(color || currentTurn, boardState),
      isGameOver: () => gameOver,
      getFen,
      getMoveHistory,
      showHintHighlight,
      clearHintHighlight,
      getHintHighlight: () => (activeHintCoords ? { ...activeHintCoords } : null),
      getFallbackBestMove,
      evaluatePositionFallback,
      getAIDifficulty: () => aiDifficulty,
      getGameContext: () => {
        const fileChars = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
        const legal = getAllLegalMoves(currentTurn);
        const legalMovesSummary = legal.map(
          (m) =>
            `${boardState[m.fromR]?.[m.fromC]?.type || 'figura'} ${fileChars[m.fromC]}${8 - m.fromR} -> ${fileChars[m.toC]}${8 - m.toR}${m.capture ? ' (uzima)' : ''}`
        );
        return {
          currentTurn,
          playerColor,
          analysisMode,
          gameOver,
          drawReason,
          inCheck: isKingInCheck(currentTurn, boardState),
          moveCount: moveHistory.length,
          fen: getFen(),
          legalMovesSummary
        };
      },
      toggleUI,
      triggerCheckmateSequence,
      testColumnCollisionSlide: (startArr, endArr, steps = 20) => {
        activeCamTransition = null;
        camera.position.set(startArr[0], startArr[1], startArr[2]);
        const path = [];
        for (let i = 1; i <= steps; i++) {
          const u = i / steps;
          const prev = camera.position.clone();
          camera.position.set(
            startArr[0] + (endArr[0] - startArr[0]) * u,
            startArr[1] + (endArr[1] - startArr[1]) * u,
            startArr[2] + (endArr[2] - startArr[2]) * u
          );
          enforceCathedralBoundsAndSolidColumns(prev, camera.position, orbitControls.target);
          path.push(camera.position.toArray().map((v) => Number(v.toFixed(3))));
        }
        renderer.render(scene, camera);
        return path;
      },
      setSinglePlayerSide: (color) => {
        gameMode = 'single';
        playerColor = color === 'b' ? 'b' : 'w';
        resetChessBoard(true);
      },
      setupCustomScenario: (pieces, turn = 'w', options = {}) => {
        if (aiTimer) {
          clearTimeout(aiTimer);
          aiTimer = null;
        }
        activeMoveTweens.length = 0;
        isAnimatingMove = false;
        gameOver = false;
        drawReason = null;
        enPassantTarget = options.enPassantTarget ? { ...options.enPassantTarget } : null;
        halfMoveClock = typeof options.halfMoveClock === 'number' ? options.halfMoveClock : 0;
        clearCheckmateSequence();
        clearSquareHighlights();
        clearAllPieces();
        for (const p of pieces) {
          const inst = instantiatePiece(p.type, p.color, p.r, p.c);
          inst.hasMoved = Boolean(p.hasMoved);
          boardState[p.r][p.c] = inst;
        }
        currentTurn = turn;
        positionHistory = [computePositionKey()];
        updateTurnUI();
        renderer.render(scene, camera);
      },
      triggerDemoCapture: () => {
        resetChessBoard(true);
        const wp = boardState[6][4];
        boardState[6][4] = null;
        boardState[4][4] = wp;
        wp.r = 4; wp.c = 4;
        wp.mesh.position.copy(boardToWorld(4, 4));

        const bp = boardState[1][3];
        boardState[1][3] = null;
        boardState[3][3] = bp;
        bp.r = 3; bp.c = 3;
        bp.mesh.position.copy(boardToWorld(3, 3));

        currentTurn = 'w';
        return executeChessMove(4, 4, 3, 3);
      },
      getState: () => ({
        gameMode,
        moveHistoryCount: moveHistory.length,
        selectedSquare,
        validMovesCount: validMoves.length,
        highlightMeshCount: squareHighlightsGroup.children.length,
        uiHidden: document.body.classList.contains('cinematic-ui-hidden'),
        playerColor,
        currentTurn,
        isAnimatingMove,
        is2DModeActive,
        gameOver,
        drawReason,
        enPassantTarget: enPassantTarget ? { ...enPassantTarget } : null,
        halfMoveClock,
        checkmateState: { ...checkmateState },
        capturedByWhite,
        capturedByBlack,
        cameraPos: camera.position.toArray(),
        cameraTarget: orbitControls.target.toArray(),
        playerCamSide,
        overheadCamSide,
        sideCamSide,
        cathedralWideSide,
        cameraKeySpeedPct,
        cameraRotSpeedPct,
        wallStoneLookIndex: currentWallStoneLookIdx,
        wallStoneLookName: WALL_STONE_LOOKS[currentWallStoneLookIdx]?.name || '',
        floorStoneLookIndex: currentFloorStoneLookIdx,
        floorStoneLookName: FLOOR_STONE_LOOKS[currentFloorStoneLookIdx]?.name || '',
        floorMaterialRoughness: cathedralFloorMats[0]?.roughness ?? null,
        floorMaterialMetalness: cathedralFloorMats[0]?.metalness ?? null,
        keyMoveVelocity: keyMoveVelocity.toArray().map((v) => Number(v.toFixed(4))),
        keyRotVelocity: {
          yaw: Number(keyRotVelocity.yaw.toFixed(4)),
          pitch: Number(keyRotVelocity.pitch.toFixed(4))
        },
        cathedralBounds: CATHEDRAL_BOUNDS,
        solidColumnsCount: CATHEDRAL_SOLID_PILLARS.filter((p) => p.isColumn).length,
        brazierPillars: CATHEDRAL_SOLID_PILLARS.filter((p) => !p.isColumn),
        telemetry: cameraTelemetry
      }),
      captureScreenshot: async (filename) => {
        renderer.render(scene, camera);
        const outCanvas = document.createElement('canvas');
        outCanvas.width = renderer.domElement.width;
        outCanvas.height = renderer.domElement.height;
        const ctx = outCanvas.getContext('2d');
        ctx.drawImage(renderer.domElement, 0, 0);

        const scale = outCanvas.width / window.innerWidth;

        // Draw Gothic Cathedral Checkmate Banner if active
        if (checkmateState.bannerVisible) {
          ctx.save();
          ctx.scale(scale, scale);
          const bw = 560;
          const bh = 168;
          const bx = (window.innerWidth - bw) / 2;
          const by = 84;

          ctx.fillStyle = 'rgba(10, 12, 20, 0.94)';
          ctx.strokeStyle = 'rgba(212, 175, 55, 0.88)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.roundRect(bx, by, bw, bh, 6);
          ctx.fill();
          ctx.stroke();

          ctx.strokeStyle = 'rgba(212, 175, 55, 0.38)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(bx + 6, by + 6, bw - 12, bh - 12, 4);
          ctx.stroke();

          ctx.textAlign = 'center';
          ctx.fillStyle = 'rgba(212, 175, 55, 0.88)';
          ctx.font = '600 12px Georgia, serif';
          ctx.fillText('✦   PRESUDA SANCTUMA   ✦', window.innerWidth / 2, by + 28);

          ctx.fillStyle = '#f5d76e';
          ctx.font = '26px serif';
          const crownChar = checkmateState.winnerColor === 'b' ? '♚' : '♔';
          ctx.fillText(crownChar, window.innerWidth / 2, by + 56);

          ctx.fillStyle = '#f7e299';
          ctx.font = 'bold 40px Georgia, serif';
          ctx.fillText('Š A H - M A T', window.innerWidth / 2, by + 102);

          ctx.strokeStyle = 'rgba(212, 175, 55, 0.65)';
          ctx.beginPath();
          ctx.moveTo(bx + 90, by + 116);
          ctx.lineTo(bx + bw - 90, by + 116);
          ctx.stroke();

          const subTxt =
            document.getElementById('checkmate-subtitle')?.textContent ||
            'BELI TRIJUMFUJE • PAO JE CRNI KRALJ';
          ctx.fillStyle = '#f0ece1';
          ctx.font = 'bold 14px Georgia, serif';
          ctx.fillText(subTxt.toUpperCase(), window.innerWidth / 2, by + 142);
          ctx.restore();
        }

        // Only draw HUD summary bar if UI is NOT hidden by cinematic mode
        if (!document.body.classList.contains('cinematic-ui-hidden')) {
          ctx.save();
          ctx.scale(scale, scale);
          ctx.fillStyle = 'rgba(12, 15, 22, 0.82)';
          ctx.strokeStyle = 'rgba(212, 175, 55, 0.45)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.roundRect(16, 16, 520, 42, 10);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#d4af37';
          ctx.font = 'bold 13px Inter, sans-serif';
          ctx.fillText('WIZARD CHESS', 30, 42);

          const turnStr = document.getElementById('turn-text')?.textContent || '';
          const modeStr = document.getElementById('mode-badge')?.textContent || '';
          ctx.fillStyle = '#f0ece1';
          ctx.font = '600 13px Inter, sans-serif';
          ctx.fillText(`${turnStr}   |   ${modeStr}`, 155, 42);
          ctx.restore();
        }

        const dataUrl = outCanvas.toDataURL('image/png');
        const res = await fetch('/api/upload-screenshot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image: dataUrl, filename })
        });
        return res.json();
      }
    };

    window.wizardChess.stepBy = (seconds, steps = 24) => {
      const subDt = seconds / steps;
      for (let i = 0; i < steps; i++) {
        stepScene(subDt, false);
      }
      renderer.render(scene, camera);
    };

    // =========================================================================
    // Main Animation Loop
    // =========================================================================
    let elapsedTotal = 0;
    function stepScene(dt, doRender = true) {
      elapsedTotal += dt;
      if (selectedPieceAura.visible) {
        const pulse = 0.98 + Math.sin(elapsedTotal * 3.2) * 0.035;
        selectedPieceAura.scale.setScalar(pulse);
        selectedPieceAura.rotation.y = elapsedTotal * 0.16;
        selectionAuraMaterial.opacity = 0.72 + Math.sin(elapsedTotal * 3.2) * 0.12;
      }
      for (const group of Object.values(sceneThemeGroups)) {
        if (group.visible) group.userData.animate?.(elapsedTotal);
      }
      opponentHologram.update(dt, elapsedTotal);
      const prevCamPos = camera.position.clone();

      for (const mixer of activeMixers) {
        mixer.update(dt);
      }

      for (let i = activeMoveTweens.length - 1; i >= 0; i--) {
        const done = activeMoveTweens[i](dt);
        if (done) activeMoveTweens.splice(i, 1);
      }

      // Feature 4: Video-game style WASD + R/F camera translation AND Arrow-key camera rotation
      // with separate UI-configurable Move Speed & Rot Speed (both default 10%) and smooth ease-in / ease-out velocity damping
      if (!isAnimatingMove) {
        const moveSpeedScale = cameraKeySpeedPct / 100;
        const rotSpeedScale = cameraRotSpeedPct / 100;
        const maxMoveSpeed = 3.2 * moveSpeedScale; // 0.32 m/s at default 10%
        const maxVertSpeed = 2.6 * moveSpeedScale; // 0.26 m/s at default 10%
        const maxRotSpeed = 1.2 * rotSpeedScale;   // 0.12 rad/s at default 10%

        const forward = new THREE.Vector3().subVectors(orbitControls.target, camera.position);
        forward.y = 0;
        if (forward.lengthSq() < 1e-6) {
          camera.getWorldDirection(forward);
          forward.y = 0;
        }
        forward.normalize();
        const right = new THREE.Vector3(-forward.z, 0, forward.x).normalize();

        const horizDir = new THREE.Vector3(0, 0, 0);
        if (heldCameraKeys.has('KeyW')) horizDir.add(forward);
        if (heldCameraKeys.has('KeyS')) horizDir.sub(forward);
        if (heldCameraKeys.has('KeyD')) horizDir.add(right);
        if (heldCameraKeys.has('KeyA')) horizDir.sub(right);
        if (horizDir.lengthSq() > 1e-6) horizDir.normalize();

        const desiredMoveVel = horizDir.multiplyScalar(maxMoveSpeed);
        if (heldCameraKeys.has('KeyR')) desiredMoveVel.y += maxVertSpeed;
        if (heldCameraKeys.has('KeyF')) desiredMoveVel.y -= maxVertSpeed;

        let desiredYawVel = 0;
        let desiredPitchVel = 0;
        if (heldCameraKeys.has('ArrowLeft')) desiredYawVel += maxRotSpeed;
        if (heldCameraKeys.has('ArrowRight')) desiredYawVel -= maxRotSpeed;
        if (heldCameraKeys.has('ArrowUp')) desiredPitchVel += maxRotSpeed;
        if (heldCameraKeys.has('ArrowDown')) desiredPitchVel -= maxRotSpeed;

        // Smooth ease-in when keys are pressed and smooth ease-out when keys are released
        const easeAlpha = 1 - Math.exp(-Math.max(0.001, dt) * 7.5);
        keyMoveVelocity.lerp(desiredMoveVel, easeAlpha);
        keyRotVelocity.yaw += (desiredYawVel - keyRotVelocity.yaw) * easeAlpha;
        keyRotVelocity.pitch += (desiredPitchVel - keyRotVelocity.pitch) * easeAlpha;

        if (keyMoveVelocity.lengthSq() < 1e-8 && desiredMoveVel.lengthSq() === 0) {
          keyMoveVelocity.set(0, 0, 0);
        }
        if (Math.abs(keyRotVelocity.yaw) < 1e-5 && desiredYawVel === 0) keyRotVelocity.yaw = 0;
        if (Math.abs(keyRotVelocity.pitch) < 1e-5 && desiredPitchVel === 0) keyRotVelocity.pitch = 0;

        const hasActiveMove = keyMoveVelocity.lengthSq() > 0;
        const hasActiveRot = keyRotVelocity.yaw !== 0 || keyRotVelocity.pitch !== 0;

        if (hasActiveMove || hasActiveRot) {
          activeCamTransition = null;

          if (hasActiveMove) {
            const moveDelta = keyMoveVelocity.clone().multiplyScalar(dt);
            const beforeMovePos = camera.position.clone();
            camera.position.add(moveDelta);
            enforceCathedralBoundsAndSolidColumns(beforeMovePos, camera.position, orbitControls.target);
            const actualMoveDelta = camera.position.clone().sub(beforeMovePos);
            orbitControls.target.add(actualMoveDelta);
          }

          if (hasActiveRot) {
            const lookOffset = new THREE.Vector3().subVectors(orbitControls.target, camera.position);
            const dist = Math.max(0.5, lookOffset.length());
            const dir = lookOffset.normalize();
            let yaw = Math.atan2(dir.x, dir.z);
            let pitch = Math.asin(Math.max(-0.98, Math.min(0.98, dir.y)));

            yaw += keyRotVelocity.yaw * dt;
            pitch = Math.max(-1.35, Math.min(1.35, pitch + keyRotVelocity.pitch * dt));

            const cosP = Math.cos(pitch);
            const newOffset = new THREE.Vector3(
              Math.sin(yaw) * cosP * dist,
              Math.sin(pitch) * dist,
              Math.cos(yaw) * cosP * dist
            );
            orbitControls.target.copy(camera.position).add(newOffset);
          }

          if (heldCameraKeys.size > 0) {
            document
              .querySelectorAll('#btn-camera-view, #btn-cam-player, #btn-cam-wide, #btn-cam-top, #btn-cam-side')
              .forEach((b) => b.classList.remove('active'));
          }
        }
      }

      if (activeCamTransition && !isAnimatingMove) {
        activeCamTransition.elapsed += dt;
        const u = Math.min(1, activeCamTransition.elapsed / activeCamTransition.duration);
        const ease = easeInOutCubic(u);
        camera.position.lerpVectors(activeCamTransition.startPos, activeCamTransition.endPos, ease);
        orbitControls.target.lerpVectors(activeCamTransition.startTarget, activeCamTransition.endTarget, ease);
        enforceCathedralBoundsAndSolidColumns(prevCamPos, camera.position, orbitControls.target);
        camera.lookAt(orbitControls.target);
        if (u >= 1) {
          activeCamTransition = null;
          flushOrbitControlsDamping();
        }
      } else if (orbitControls.enabled && !isAnimatingMove) {
        orbitControls.update();
        enforceCathedralBoundsAndSolidColumns(prevCamPos, camera.position, orbitControls.target);
        camera.lookAt(orbitControls.target);
      } else if (isAnimatingMove) {
        enforceCathedralBoundsAndSolidColumns(prevCamPos, camera.position, orbitControls.target);
        camera.lookAt(orbitControls.target);
      }

      if (impactFlashLight.intensity > 0) {
        impactFlashLight.intensity = Math.max(0, impactFlashLight.intensity - dt * 28);
      }

      for (let i = shatterDebris.length - 1; i >= 0; i--) {
        const d = shatterDebris[i];
        d.life -= dt;
        if (d.life <= 0) {
          scene.remove(d.mesh);
          shatterDebris.splice(i, 1);
          continue;
        }
        d.vel.y -= 9.8 * dt;
        d.mesh.position.addScaledVector(d.vel, dt);
        if (d.mesh.position.y < BOARD_SURFACE_Y + 0.03) {
          d.mesh.position.y = BOARD_SURFACE_Y + 0.03;
          d.vel.y *= -0.35;
          d.vel.x *= 0.72;
          d.vel.z *= 0.72;
        }
        // Bounce flying stone shards off intact pieces on the board so all statues feel solid
        if (d.mesh.position.y < BOARD_SURFACE_Y + 0.48) {
          for (let r = 0; r < 8; r++) {
            for (let c = 0; c < 8; c++) {
              const p = boardState[r][c];
              if (p && p.mesh) {
                const rx = d.mesh.position.x - p.mesh.position.x;
                const rz = d.mesh.position.z - p.mesh.position.z;
                const rDist = Math.hypot(rx, rz);
                if (rDist < 0.165 && rDist > 0.0001) {
                  const nx = rx / rDist;
                  const nz = rz / rDist;
                  d.mesh.position.x = p.mesh.position.x + nx * 0.165;
                  d.mesh.position.z = p.mesh.position.z + nz * 0.165;
                  const vn = d.vel.x * nx + d.vel.z * nz;
                  if (vn < 0) {
                    d.vel.x -= 1.55 * vn * nx;
                    d.vel.z -= 1.55 * vn * nz;
                  }
                }
              }
            }
          }
        }
        d.mesh.rotation.x += d.rotVel.x * dt;
        d.mesh.rotation.y += d.rotVel.y * dt;
        d.mesh.rotation.z += d.rotVel.z * dt;
        if (d.life < 0.5) {
          const s = Math.max(0.01, d.life * 2);
          d.mesh.scale.setScalar((d.baseScale || 0.036) * s);
        }
      }

      // Advance volumetric GLSL brazier flames & active warm firelight flicker (muted in Park Zen mode)
      if (ambienceMode !== 'park') {
        for (let i = 0; i < brazierFireUniforms.length; i++) {
          brazierFireUniforms[i].uTime.value = elapsedTotal;
        }
        for (let i = 0; i < brazierGlowSprites.length; i++) {
          const sp = brazierGlowSprites[i];
          const baseOp = sp.userData.baseOpacity || 0.4;
          const seed = sp.userData.seed || 0;
          sp.material.opacity =
            baseOp +
            Math.sin(elapsedTotal * 5.2 + seed) * 0.045 +
            Math.cos(elapsedTotal * 8.4 + seed * 1.3) * 0.025;
        }
        for (let i = 0; i < brazierLights.length; i++) {
          const baseInt = brazierLights[i].userData.baseIntensity || 3.2;
          brazierLights[i].intensity =
            baseInt +
            Math.sin(elapsedTotal * 5.6 + i * 1.7) * 0.28 +
            Math.cos(elapsedTotal * 9.1 + i) * 0.16;
        }
      } else {
        for (let i = 0; i < brazierLights.length; i++) {
          brazierLights[i].intensity = 0;
        }
      }

      if (isAnimatingMove || activeMoveTweens.length > 0 || shatterDebris.length > 0 || checkmateState.active) {
        renderer.shadowMap.needsUpdate = true;
      }

      if (doRender) {
        renderer.render(scene, camera);
      }
    }

    let manualStepMode = false;
    window.wizardChess.setManualStepMode = (v) => {
      manualStepMode = Boolean(v);
    };

    function animate() {
      if (!navigator.webdriver && !manualStepMode) {
        requestAnimationFrame(animate);
      }
      if (manualStepMode) return;
      const dt = Math.min(clock.getDelta(), 0.1);
      if (is2DModeActive && !isAnimatingMove && activeMoveTweens.length === 0 && !checkmateState.active) {
        return;
      }
      stepScene(dt || 0.016, true);
    }

    window.addEventListener('resize', () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      const nextMaxPixelRatio = window.innerWidth <= 768 ? 1.5 : 2;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, nextMaxPixelRatio));
      renderer.setSize(window.innerWidth, window.innerHeight);
    });


    // Startup sequence (Standalone Single-Player AI Studio Applet)
    (async () => {
      await loadAllAssets();
      const params = new URLSearchParams(window.location.search);
      const urlSide = params.get('side');
      if (urlSide === 'b' || urlSide === 'black') {
        playerColor = 'b';
      }
      resetChessBoard(true);
      if (navigator.webdriver) {
        window.wizardChess.stepBy(0.9, 15);
      } else {
        animate();
      }
    })();
}
