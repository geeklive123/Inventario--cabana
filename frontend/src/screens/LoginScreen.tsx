import React, { useRef, useState } from 'react';
import { ApiError } from '../api/errors';
import { BrandLogo } from '../components/BrandLogo';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { BranchIcon, RegisterIcon, ShieldIcon, UsersIcon } from '../components/Icons';

interface LoginScreenProps {
  onLogin: (email: string, password: string) => Promise<void>;
  sessionNotice: string | null;
  onClearNotice: () => void;
}

const DEMO_EMAILS = [
  { label: 'Admin Demo', email: 'admin.demo@example.test' },
  { label: 'Cajera 1', email: 'cajera1.demo@example.test' },
  { label: 'Cajera 2', email: 'cajera2.demo@example.test' },
  { label: 'Cajera 3', email: 'cajera3.demo@example.test' },
  { label: 'Cajera 4', email: 'cajera4.demo@example.test' },
];

export function LoginScreen({ onLogin, sessionNotice, onClearNotice }: LoginScreenProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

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

  function selectDemoEmail(demoEmail: string) {
    setEmail(demoEmail);
    setErrorMsg(null);
    setFieldErrors({});
    passwordInputRef.current?.focus();
  }

  return (
    <div className="mj-login-layout">
      <aside className="mj-login-hero" aria-label="Presentación de Mundo Juguete">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <BrandLogo inverted />
          <span className="mj-hero-badge">Sprint 01 · Gestión y Cajas</span>
        </div>

        <div className="mj-hero-content">
          <h2 className="mj-hero-title">
            Operación ágil y ordenada para cada sucursal de la juguetería
          </h2>
          <p className="mj-hero-subtitle">
            Administra usuarios, sucursales y cajas, o selecciona tu puesto de atención con
            sesiones protegidas y control por rol.
          </p>

          <div className="mj-hero-pills">
            <div className="mj-hero-pill">
              <BranchIcon size={20} />
              <div>
                <strong>Multi-sucursal</strong>
                <div style={{ opacity: 0.84 }}>Asignación controlada por usuario y turno</div>
              </div>
            </div>
            <div className="mj-hero-pill">
              <RegisterIcon size={20} />
              <div>
                <strong>Cajas individuales</strong>
                <div style={{ opacity: 0.84 }}>Una sesión abierta por caja y responsable</div>
              </div>
            </div>
            <div className="mj-hero-pill">
              <UsersIcon size={20} />
              <div>
                <strong>Acceso por rol</strong>
                <div style={{ opacity: 0.84 }}>Panel diferenciado para administración y cajeras</div>
              </div>
            </div>
            <div className="mj-hero-pill">
              <ShieldIcon size={20} />
              <div>
                <strong>Sesión segura</strong>
                <div style={{ opacity: 0.84 }}>Cookies de sesión web y validación CSRF</div>
              </div>
            </div>
          </div>
        </div>

        <div className="mj-hero-footer">
          Entorno de desarrollo local · Los permisos definitivos se validan en el servidor Laravel.
        </div>
      </aside>

      <main className="mj-login-panel">
        <div className="mj-login-card">
          <div className="mj-login-card-header">
            <BrandLogo />
            <h1>Iniciar sesión</h1>
            <p>Ingresa con tu cuenta de Mundo Juguete para acceder a tu panel.</p>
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
                placeholder="usuario@example.test"
                autoComplete="username"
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
              <div className="mj-input-wrap">
                <input
                  ref={passwordInputRef}
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  className={`mj-input ${fieldErrors.password ? 'has-error' : ''}`}
                  style={{ paddingRight: 84 }}
                  placeholder="Ingresa tu contraseña"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={submitting}
                  required
                />
                <button
                  type="button"
                  className="mj-input-suffix-btn"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                >
                  {showPassword ? 'Ocultar' : 'Mostrar'}
                </button>
              </div>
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
              style={{ marginTop: 6, minHeight: 46 }}
            >
              {submitting ? (
                <>
                  <span className="mj-spinner mj-spinner-sm" aria-hidden="true" />
                  <span>Verificando acceso...</span>
                </>
              ) : (
                'Ingresar al sistema'
              )}
            </button>
          </form>

          <div className="mj-demo-accounts">
            <p className="mj-demo-accounts-title">
              Cuentas locales de demostración (completar correo)
            </p>
            <div className="mj-demo-chips">
              {DEMO_EMAILS.map((item) => (
                <button
                  key={item.email}
                  type="button"
                  className="mj-demo-chip"
                  onClick={() => selectDemoEmail(item.email)}
                  title={`Usar ${item.email}`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
