import React, { useState } from 'react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'hud' | 'dock';
  onAfterAction?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'hud',
  onAfterAction,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        id={variant === 'hud' ? 'btn-pwa-install-hud' : 'btn-pwa-install-dock'}
        className={`hud-btn pwa-install-btn pwa-install-${variant}`}
        title="Instaliraj Wizard Chess 3D na uređaj"
        onClick={async () => {
          await install();
          onAfterAction?.();
        }}
      >
        📲 {variant === 'hud' ? 'Instaliraj' : 'Instaliraj aplikaciju'}
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          id={variant === 'hud' ? 'btn-pwa-ios-hud' : 'btn-pwa-ios-dock'}
          className={`hud-btn pwa-install-btn pwa-install-${variant}`}
          title="Dodaj aplikaciju na početni ekran (iOS Safari)"
          onClick={() => setShowIOSGuide(true)}
        >
          📲 {variant === 'hud' ? 'Dodaj app' : 'Instaliraj (iOS)'}
        </button>

        {showIOSGuide && (
          <div
            className="pwa-ios-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pwa-ios-modal-title"
            onClick={() => setShowIOSGuide(false)}
          >
            <div className="pwa-ios-modal-card" onClick={(e) => e.stopPropagation()}>
              <h3 id="pwa-ios-modal-title" className="pwa-ios-modal-title">
                Instaliraj na iPhone / iPad
              </h3>
              <p className="pwa-ios-modal-text">
                1. Dodirni dugme <strong>Podeli (Share)</strong> u Safari traci.
                <br />
                2. Skroluj naniže i izaberi <strong>Dodaj na početni ekran</strong> (Add to Home
                Screen).
              </p>
              <button
                type="button"
                className="hud-btn pwa-ios-modal-close"
                onClick={() => {
                  setShowIOSGuide(false);
                  onAfterAction?.();
                }}
              >
                Zatvori
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="pwa-offline-banner" role="status" aria-live="polite">
      <span className="pwa-offline-dot" aria-hidden="true" />
      <span>Offline režim — 2D, Stockfish AI i lokalne zagonetke rade</span>
    </div>
  );
};
