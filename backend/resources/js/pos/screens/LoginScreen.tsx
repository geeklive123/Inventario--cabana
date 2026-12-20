import React, { useState } from 'react';
import { ApiError } from '../api/errors';
import { BrandLogo } from '../components/BrandLogo';
import { FeedbackBanner } from '../components/FeedbackBanner';

interface LoginScreenProps {
  onLogin: (email: string, password: string) => Promise<void>;
  sessionNotice: string | null;
  onClearNotice: () => void;
}

export function LoginScreen({ onLogin, sessionNotice, onClearNotice }: LoginScreenProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    onClearNotice();
    setErrorMsg(null);
    setFieldErrors({});

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMsg('Ingresa tu correo electrónico y contraseña para continuar.');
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
        setErrorMsg(err.message);
        setFieldErrors(err.fieldErrors);
      } else {
        setErrorMsg('No fue posible iniciar sesión en este momento. Intenta nuevamente.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mj-login-layout">
      <main className="mj-login-panel">
        <div className="mj-login-card">
          <div className="mj-login-card-header">
            <BrandLogo centered />
          </div>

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

          <form className="mj-form-grid" onSubmit={handleSubmit} noValidate>
            <div className="mj-field">
              <label className="mj-label" htmlFor="login-email">
                Correo electrónico
              </label>
              <input
                id="login-email"
                type="email"
                className={`mj-input ${fieldErrors.email ? 'has-error' : ''}`}
                autoComplete="username"
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={submitting}
                required
              />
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
              <input
                id="login-password"
                type="password"
                className={`mj-input ${fieldErrors.password ? 'has-error' : ''}`}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={submitting}
                required
              />
              {fieldErrors.password?.map((msg, idx) => (
                <span key={idx} className="mj-field-error">
                  {msg}
                </span>
              ))}
            </div>

            <button
              type="submit"
              className="mj-btn mj-btn-primary mj-btn-block"
              disabled={submitting}
              style={{ marginTop: 4, minHeight: 44 }}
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
        </div>
      </main>
    </div>
  );
}
