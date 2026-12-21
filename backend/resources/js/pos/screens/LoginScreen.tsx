import React, { useEffect, useRef, useState } from 'react';
import { getDeviceStatus } from '../api/client';
import { ApiError } from '../api/errors';
import { BrandLogo } from '../components/BrandLogo';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { AlertIcon, EyeIcon, EyeOffIcon, LockIcon, MailIcon } from '../components/Icons';

interface LoginScreenProps {
  onLogin: (email: string, password: string) => Promise<void>;
  /** Entrada rápida de cajeras con PIN; solo se ofrece si este equipo está autorizado. */
  onPinLogin?: (pin: string) => Promise<void>;
  sessionNotice: string | null;
  onClearNotice: () => void;
}

export function LoginScreen({ onLogin, onPinLogin, sessionNotice, onClearNotice }: LoginScreenProps) {
  const [deviceName, setDeviceName] = useState<string | null>(null);
  const [mode, setMode] = useState<'pin' | 'email'>('email');

  useEffect(() => {
    if (!onPinLogin) return;
    let cancelled = false;
    getDeviceStatus()
      .then((status) => {
        if (cancelled || !status.authorized) return;
        setDeviceName(status.name);
        setMode('pin');
      })
      .catch(() => {
        /* sin equipo autorizado se entra con correo, como siempre */
      });
    return () => {
      cancelled = true;
    };
  }, [onPinLogin]);

  const pinAvailable = onPinLogin !== undefined && deviceName !== null;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  function trackCapsLock(event: React.KeyboardEvent<HTMLInputElement>) {
    if (typeof event.getModifierState === 'function') {
      setCapsLockOn(event.getModifierState('CapsLock'));
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    onClearNotice();
    setErrorMsg(null);
    setFieldErrors({});

    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !password) {
      setErrorMsg('Ingresa tu correo electrónico y contraseña para continuar.');
      (trimmedEmail ? passwordRef : emailRef).current?.focus();
      return;
    }

    setSubmitting(true);
    const currentPassword = password;
    try {
      await onLogin(trimmedEmail, currentPassword);
      setPassword('');
    } catch (err) {
      setPassword('');
      if (err instanceof ApiError) {
        const fields = err.fieldErrors ?? {};
        const fieldMessages = Object.values(fields).flat();
        // Si el error ya se muestra junto a un campo, no se repite en el banner.
        setErrorMsg(fieldMessages.includes(err.message) ? null : err.message);
        setFieldErrors(fields);
      } else {
        setErrorMsg('No fue posible iniciar sesión en este momento. Intenta nuevamente.');
      }
      window.setTimeout(() => passwordRef.current?.focus(), 0);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mj-login-layout">
      <LoginDecor />
      <main className="mj-login-panel">
        <div className="mj-login-stack">
          <header className="mj-login-brand">
            <BrandLogo centered />
            <p className="mj-login-system">Sistema de inventario</p>
          </header>

          <div className="mj-login-card">
            <div className="mj-login-card-header">
              <h1 className="mj-login-title">Inicia sesión</h1>
              <p className="mj-login-hint">
                {pinAvailable && mode === 'pin'
                  ? `Equipo autorizado: ${deviceName}`
                  : 'Entra con tu cuenta de empleado.'}
              </p>
            </div>

            {pinAvailable && (
              <div className="mj-login-modes" role="tablist" aria-label="Forma de entrar">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'pin'}
                  className={mode === 'pin' ? 'is-active' : ''}
                  onClick={() => setMode('pin')}
                >
                  PIN de cajera
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'email'}
                  className={mode === 'email' ? 'is-active' : ''}
                  onClick={() => setMode('email')}
                >
                  Correo y contraseña
                </button>
              </div>
            )}

            <FeedbackBanner
              kind="warning"
              message={sessionNotice}
              onDismiss={onClearNotice}
            />

            <FeedbackBanner
              kind="error"
              message={errorMsg}
              onDismiss={() => setErrorMsg(null)}
            />

            {pinAvailable && mode === 'pin' && onPinLogin ? (
              <PinPad onSubmit={onPinLogin} onBeforeSubmit={onClearNotice} />
            ) : (
            <form className="mj-form-grid" onSubmit={handleSubmit} noValidate>
              <div className="mj-field">
                <label className="mj-label" htmlFor="login-email">
                  Correo electrónico
                </label>
                <div className="mj-login-input">
                  <span className="mj-login-input-icon">
                    <MailIcon size={18} />
                  </span>
                  <input
                    id="login-email"
                    type="email"
                    inputMode="email"
                    className={`mj-input ${fieldErrors.email ? 'has-error' : ''}`}
                    autoComplete="username"
                    placeholder="nombre@ejemplo.com"
                    autoCapitalize="none"
                    spellCheck={false}
                    autoFocus
                    ref={emailRef}
                    maxLength={255}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    readOnly={submitting}
                    aria-invalid={fieldErrors.email ? true : undefined}
                    required
                  />
                </div>
                {fieldErrors.email?.map((msg, idx) => (
                  <span key={idx} className="mj-field-error">
                    {msg}
                  </span>
                ))}
              </div>

              <div className="mj-field">
                <label className="mj-label" htmlFor="login-password">
                  Contraseña
                </label>
                <div className="mj-login-input has-toggle">
                  <span className="mj-login-input-icon">
                    <LockIcon size={18} />
                  </span>
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    className={`mj-input ${fieldErrors.password ? 'has-error' : ''}`}
                    autoComplete="current-password"
                    placeholder="Tu contraseña"
                    ref={passwordRef}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyDown={trackCapsLock}
                    onKeyUp={trackCapsLock}
                    onBlur={() => setCapsLockOn(false)}
                    readOnly={submitting}
                    aria-invalid={fieldErrors.password ? true : undefined}
                    required
                  />
                  <button
                    type="button"
                    className="mj-login-toggle"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    aria-pressed={showPassword}
                    aria-controls="login-password"
                    disabled={submitting}
                  >
                    {showPassword ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
                  </button>
                </div>
                {capsLockOn && (
                  <span className="mj-login-caps" role="status">
                    <AlertIcon size={15} />
                    Bloq Mayús está activado
                  </span>
                )}
                {fieldErrors.password?.map((msg, idx) => (
                  <span key={idx} className="mj-field-error">
                    {msg}
                  </span>
                ))}
              </div>

              <button
                type="submit"
                className="mj-btn mj-btn-primary mj-btn-block mj-login-submit"
                disabled={submitting}
              >
                {submitting ? (
                  <>
                    <span className="mj-spinner mj-spinner-sm" aria-hidden="true" />
                    <span>Ingresando...</span>
                  </>
                ) : (
                  'Ingresar'
                )}
              </button>
            </form>
            )}

            <p className="mj-login-help">
              ¿No puedes entrar? Pide al administrador que revise o restablezca tu cuenta.
            </p>
          </div>

          <p className="mj-login-legal">
            <LockIcon size={14} />
            Acceso exclusivo para el personal de Importadora Cabana.
          </p>
        </div>
      </main>
    </div>
  );
}

const PIN_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

function PinPad({
  onSubmit,
  onBeforeSubmit,
}: {
  onSubmit: (pin: string) => Promise<void>;
  onBeforeSubmit: () => void;
}) {
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  function press(digit: string) {
    if (submitting) return;
    setError(null);
    setPin((p) => (p.length >= 6 ? p : p + digit));
    inputRef.current?.focus();
  }

  async function submit(event?: React.FormEvent) {
    event?.preventDefault();
    if (submitting) return;
    if (pin.length < 4) {
      setError('El PIN tiene de 4 a 6 números.');
      return;
    }
    onBeforeSubmit();
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(pin);
    } catch (err) {
      setPin('');
      setError(err instanceof ApiError ? err.message : 'No fue posible entrar con PIN. Intenta nuevamente.');
      window.setTimeout(() => inputRef.current?.focus(), 0);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="mj-pin" onSubmit={(e) => void submit(e)} noValidate>
      <label className="mj-label" htmlFor="login-pin">
        Tu PIN
      </label>
      <div className="mj-pin-display">
        <input
          id="login-pin"
          ref={inputRef}
          type="password"
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          className="mj-pin-input"
          maxLength={6}
          value={pin}
          onChange={(e) => {
            setError(null);
            setPin(e.target.value.replace(/\D/g, '').slice(0, 6));
          }}
          readOnly={submitting}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'login-pin-error' : undefined}
        />
        <div className="mj-pin-dots" aria-hidden="true">
          {Array.from({ length: Math.max(4, pin.length) }, (_, i) => (
            <span key={i} className={i < pin.length ? 'is-filled' : ''} />
          ))}
        </div>
      </div>
      {error && (
        <span id="login-pin-error" className="mj-field-error" role="alert">
          {error}
        </span>
      )}
      <div className="mj-pin-keys">
        {PIN_KEYS.map((k) => (
          <button key={k} type="button" className="mj-pin-key" onClick={() => press(k)} disabled={submitting}>
            {k}
          </button>
        ))}
        <button
          type="button"
          className="mj-pin-key is-muted"
          onClick={() => {
            setError(null);
            setPin((p) => p.slice(0, -1));
            inputRef.current?.focus();
          }}
          disabled={submitting || pin === ''}
          aria-label="Borrar un número"
        >
          Borrar
        </button>
        <button type="button" className="mj-pin-key" onClick={() => press('0')} disabled={submitting}>
          0
        </button>
        <button type="submit" className="mj-pin-key is-primary" disabled={submitting || pin.length < 4}>
          {submitting ? <span className="mj-spinner mj-spinner-sm" aria-hidden="true" /> : 'Entrar'}
        </button>
      </div>
    </form>
  );
}

/** Bloques de juguete planos (aro, bloques, triángulo, puntos) anclados a las esquinas. */
function LoginDecor() {
  return (
    <div className="mj-login-decor" aria-hidden="true">
      <svg className="mj-deco mj-deco-ring" viewBox="0 0 200 200">
        <circle cx="100" cy="100" r="76" fill="none" stroke="#2C87C8" strokeWidth="32" />
      </svg>
      <svg className="mj-deco mj-deco-block" viewBox="0 0 200 200">
        <rect x="20" y="20" width="160" height="160" rx="28" fill="#2C87C8" transform="rotate(-14 100 100)" />
      </svg>
      <svg className="mj-deco mj-deco-cube" viewBox="0 0 100 100">
        <rect x="14" y="14" width="72" height="72" rx="14" fill="#1A5D90" transform="rotate(12 50 50)" />
      </svg>
      <svg className="mj-deco mj-deco-tri" viewBox="0 0 160 140">
        <path d="M80 8 L152 124 Q158 134 146 134 L14 134 Q2 134 8 124 Z" fill="#1A5D90" />
      </svg>
      <svg className="mj-deco mj-deco-sun" viewBox="0 0 100 100">
        <circle cx="50" cy="50" r="50" fill="#F9ED30" />
      </svg>
      <svg className="mj-deco mj-deco-dot" viewBox="0 0 100 100">
        <circle cx="50" cy="50" r="50" fill="#F9ED30" />
      </svg>
      <svg className="mj-deco mj-deco-grid" viewBox="0 0 40 68">
        <g fill="#2C87C8">
          <circle cx="6" cy="6" r="6" /><circle cx="34" cy="6" r="6" />
          <circle cx="6" cy="34" r="6" /><circle cx="34" cy="34" r="6" />
          <circle cx="6" cy="62" r="6" /><circle cx="34" cy="62" r="6" />
        </g>
      </svg>
    </div>
  );
}
