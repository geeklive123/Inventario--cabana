import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { apiRequest } from '../api/client';
import { ApiError } from '../api/errors';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { CheckCircleIcon, QrCodeIcon } from '../components/Icons';
import { formatServerDateTime } from '../utils/datetime';

type Environment = 'production' | 'certification';
type SecretKey = 'username' | 'password' | 'aes_key' | 'account_credit';
type Settings = {
  configured: boolean;
  environment?: Environment;
  enabled: boolean;
  branch_code?: string;
  validation_status: string | null;
  validated_at: string | null;
  /** El servidor puede contactar al banco. Si no lo dice, se intenta y él responde. */
  can_test?: boolean;
  /** El servidor permite encender los cobros reales. */
  can_enable?: boolean;
};
type Step = 'data' | 'test' | 'enable';
type Feedback = { kind: 'success' | 'error'; text: string };

const AES_KEY_BYTES = 32;

const ENVIRONMENTS: Record<Environment, { label: string; hint: string; url: string }> = {
  production: {
    label: 'Producción',
    hint: 'Cobros de verdad a tus clientes.',
    url: 'https://apimkt.baneco.com.bo/ApiGateway/',
  },
  certification: {
    label: 'Certificación',
    hint: 'Ambiente de pruebas del banco.',
    url: 'https://apimktdesa.baneco.com.bo/ApiGateway/',
  },
};

const EMPTY_SECRETS: Record<SecretKey, string> = { username: '', password: '', aes_key: '', account_credit: '' };

const SECRET_FIELDS: Array<{ key: SecretKey; label: string; hidden: boolean; hint?: string }> = [
  { key: 'username', label: 'Usuario API', hidden: false },
  { key: 'password', label: 'Contraseña API', hidden: true },
  { key: 'aes_key', label: 'Clave AES', hidden: true, hint: `La entrega el banco. Tiene ${AES_KEY_BYTES} caracteres.` },
  { key: 'account_credit', label: 'Cuenta receptora', hidden: true, hint: 'Donde el banco deposita los cobros.' },
];

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/** Campo de texto con etiqueta, ayuda, error y botón «Mostrar» cuando el dato es secreto. */
function TextField({
  label,
  value,
  onChange,
  secret = false,
  hint,
  error,
  autoComplete = 'off',
  placeholder,
  maxLength,
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  secret?: boolean;
  hint?: string;
  error?: string;
  autoComplete?: string;
  placeholder?: string;
  maxLength?: number;
  autoFocus?: boolean;
}) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const note = error ?? hint;
  return (
    <div className="mj-field">
      <label className="mj-label" htmlFor={id}>
        {label}
      </label>
      <div className="mj-input-wrap">
        <input
          id={id}
          className={`mj-input ${secret ? 'mj-bank-secret' : ''} ${error ? 'has-error' : ''}`}
          type={secret && !visible ? 'password' : 'text'}
          value={value}
          maxLength={maxLength}
          placeholder={placeholder}
          autoComplete={autoComplete}
          autoCapitalize="none"
          spellCheck={false}
          autoFocus={autoFocus}
          aria-invalid={error ? true : undefined}
          aria-describedby={note ? `${id}-nota` : undefined}
          onChange={(event) => onChange(event.target.value)}
        />
        {secret && value !== '' && (
          <button
            type="button"
            className="mj-input-suffix-btn"
            aria-label={`${visible ? 'Ocultar' : 'Mostrar'} ${label.toLowerCase()}`}
            onClick={() => setVisible((current) => !current)}
          >
            {visible ? 'Ocultar' : 'Mostrar'}
          </button>
        )}
      </div>
      {note && (
        <span id={`${id}-nota`} className={error ? 'mj-field-error' : 'mj-field-hint'} role={error ? 'alert' : undefined}>
          {note}
        </span>
      )}
    </div>
  );
}

function StepRow({
  number,
  title,
  done,
  detail,
  action,
  children,
}: {
  number: number;
  title: string;
  done: boolean;
  detail: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="mj-bank-step">
      <span className={`mj-bank-mark ${done ? 'is-done' : ''}`}>
        {done ? <CheckCircleIcon size={18} /> : <span aria-hidden="true">{number}</span>}
        <span className="mj-sr-only">{done ? 'Paso listo' : `Paso ${number}, pendiente`}</span>
      </span>
      <div className="mj-bank-step-text">
        <h3>{title}</h3>
        <p>{detail}</p>
      </div>
      {action && <div className="mj-bank-step-action">{action}</div>}
      {children && <div className="mj-bank-step-body">{children}</div>}
    </li>
  );
}

export function BankSettingsScreen({
  simulatedBank = false,
  embedded = false,
  onCapabilitiesChanged,
}: {
  simulatedBank?: boolean;
  embedded?: boolean;
  onCapabilitiesChanged?: () => void;
}) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [open, setOpen] = useState<Step | null>(null);
  const [environment, setEnvironment] = useState<Environment>('production');
  const [secrets, setSecrets] = useState(EMPTY_SECRETS);
  const [branch, setBranch] = useState('');
  const [identity, setIdentity] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    let mounted = true;
    setLoadError(null);
    apiRequest<Settings>('/api/admin/bank-settings')
      .then((data) => {
        if (!mounted) return;
        setSettings(data);
        setEnvironment(data.environment ?? 'production');
        setBranch(data.branch_code ?? '');
        if (!data.configured && !simulatedBank) setOpen('data');
      })
      .catch(() => {
        if (mounted) setLoadError('No se pudo consultar la configuración del banco.');
      });
    return () => {
      mounted = false;
    };
  }, [reloadKey, simulatedBank]);

  // Al fallar el guardado, el foco va al primer dato por corregir.
  useEffect(() => {
    if (Object.keys(errors).length === 0) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  const title = embedded ? (
    <h2 className="mj-card-title">Banco Económico</h2>
  ) : (
    <h1 className="mj-page-title">Configuración del banco</h1>
  );

  if (!settings) {
    return (
      <section className="mj-page mj-bank">
        {title}
        {loadError ? (
          <>
            <FeedbackBanner kind="error" message={loadError} />
            <button type="button" className="mj-btn mj-btn-secondary" onClick={() => setReloadKey((key) => key + 1)}>
              Reintentar
            </button>
          </>
        ) : (
          <p role="status" className="mj-field-hint">
            Consultando la configuración…
          </p>
        )}
      </section>
    );
  }

  const savedEnvironment = settings.environment ?? 'production';
  const changesEnvironment = settings.configured && environment !== savedEnvironment;
  // Sin datos guardados que conservar, los cuatro son obligatorios.
  const needsAll = !settings.configured || changesEnvironment;
  const tested = settings.validation_status === 'success';
  const testFailed = settings.validation_status === 'failed';
  const serverBlocksTest = settings.can_test === false;
  const serverBlocksEnable = settings.can_enable === false;

  /** Abre un paso (o los cierra todos) y olvida lo escrito, para no dejar secretos en pantalla. */
  function openStep(step: Step | null) {
    setOpen(step);
    setSecrets(EMPTY_SECRETS);
    setIdentity('');
    setErrors({});
    setEnvironment(savedEnvironment);
    setBranch(settings?.branch_code ?? '');
    if (step) setFeedback(null);
  }

  function showError(error: unknown, fallback: string) {
    if (!(error instanceof ApiError)) {
      setFeedback({ kind: 'error', text: fallback });
      return;
    }
    const byField: Record<string, string> = {};
    for (const [field, messages] of Object.entries(error.fieldErrors)) byField[field] = messages[0];
    if (byField.current_password) byField.current_password = 'Esa no es tu contraseña. Vuelve a escribirla.';
    setErrors(byField);
    const inField = ['current_password', ...SECRET_FIELDS.map((field) => field.key as string)];
    if (!Object.keys(byField).some((field) => inField.includes(field))) {
      setFeedback({ kind: 'error', text: error.message });
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (simulatedBank || busy) return;
    const found: Record<string, string> = {};
    if (needsAll) {
      for (const { key } of SECRET_FIELDS) if (secrets[key].trim() === '') found[key] = 'Falta este dato.';
    }
    if (secrets.aes_key !== '' && byteLength(secrets.aes_key) !== AES_KEY_BYTES) {
      found.aes_key = `Debe tener ${AES_KEY_BYTES} caracteres; escribiste ${byteLength(secrets.aes_key)}.`;
    }
    if (identity === '') found.current_password = 'Escribe tu contraseña para guardar.';
    setErrors(found);
    setFeedback(null);
    if (Object.keys(found).length > 0) return;

    setBusy(true);
    try {
      const result = await apiRequest<Settings>('/api/admin/bank-settings', {
        method: 'PUT',
        body: {
          environment,
          base_url: ENVIRONMENTS[environment].url,
          ...secrets,
          branch_code: branch,
          current_password: identity,
        },
      });
      setSettings(result);
      setOpen(null);
      setSecrets(EMPTY_SECRETS);
      setIdentity('');
      setFeedback({ kind: 'success', text: 'Datos guardados. Ahora prueba la conexión.' });
      onCapabilitiesChanged?.();
    } catch (error) {
      showError(error, 'No se pudieron guardar los datos. Intenta de nuevo.');
    } finally {
      setBusy(false);
    }
  }

  async function testConnection() {
    setBusy(true);
    setFeedback(null);
    try {
      const result = await apiRequest<{ validation_status: string; validated_at: string }>(
        '/api/admin/bank-settings/test',
        { method: 'POST', body: { current_password: identity, confirmed: true } },
      );
      setSettings((previous) =>
        previous
          ? { ...previous, validation_status: result.validation_status, validated_at: result.validated_at }
          : previous,
      );
      setOpen(null);
      setFeedback(
        result.validation_status === 'success'
          ? { kind: 'success', text: 'El banco aceptó los datos. La conexión funciona.' }
          : { kind: 'error', text: 'El banco no aceptó los datos o no respondió. Revísalos y prueba de nuevo.' },
      );
      onCapabilitiesChanged?.();
    } catch (error) {
      showError(error, 'No se pudo hacer la prueba. Intenta de nuevo.');
    } finally {
      setIdentity('');
      setBusy(false);
    }
  }

  async function toggleEnabled() {
    if (!settings) return;
    setBusy(true);
    setFeedback(null);
    try {
      const result = await apiRequest<Settings>('/api/admin/bank-settings/enable', {
        method: 'POST',
        body: { current_password: identity, enabled: !settings.enabled },
      });
      setSettings(result);
      setOpen(null);
      setFeedback({
        kind: 'success',
        text: result.enabled ? 'Listo: las cajas ya pueden cobrar con QR.' : 'Cobros QR apagados en todas las cajas.',
      });
      onCapabilitiesChanged?.();
    } catch (error) {
      showError(error, 'No se pudo cambiar el estado de los cobros QR. Intenta de nuevo.');
    } finally {
      setIdentity('');
      setBusy(false);
    }
  }

  const identityField = (
    <TextField
      label="Tu contraseña de administrador"
      secret
      value={identity}
      onChange={setIdentity}
      autoComplete="current-password"
      error={errors.current_password}
      hint="La misma con la que entras a Cabana."
      autoFocus={open === 'test' || open === 'enable'}
    />
  );

  function confirmPanel(text: string, label: string, onConfirm: () => void, danger = false) {
    return (
      <form
        ref={formRef}
        className="mj-bank-confirm"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (busy) return;
          if (identity === '') {
            setErrors({ current_password: 'Escribe tu contraseña para continuar.' });
            return;
          }
          setErrors({});
          onConfirm();
        }}
      >
        <p>{text}</p>
        {identityField}
        <div className="mj-bank-buttons">
          <button type="submit" className={`mj-btn ${danger ? 'mj-bank-danger' : 'mj-btn-primary'}`} disabled={busy}>
            {busy ? 'Un momento…' : label}
          </button>
          <button type="button" className="mj-btn mj-btn-secondary" disabled={busy} onClick={() => openStep(null)}>
            Cancelar
          </button>
        </div>
      </form>
    );
  }

  let summary = 'Las cajas pueden generar códigos QR y cobrar con ellos.';
  if (!settings.enabled) {
    summary = !settings.configured
      ? 'Para encenderlos, empieza por cargar los datos que te dio el banco.'
      : testFailed
        ? 'La última prueba con el banco falló. Revisa los datos y vuelve a probar.'
        : !tested
          ? 'Los datos están guardados. Falta probar la conexión con el banco.'
          : 'Todo está listo. Solo falta encenderlos.';
  }
  const testDate = formatServerDateTime(settings.validated_at, 'fecha desconocida');

  return (
    <section className="mj-page mj-bank">
      {title}

      <div className={`mj-bank-status ${settings.enabled ? 'is-on' : ''}`}>
        <QrCodeIcon size={24} />
        <div>
          <strong>{settings.enabled ? 'Cobros QR encendidos' : 'Cobros QR apagados'}</strong>
          <p>{summary}</p>
        </div>
      </div>

      {simulatedBank && (
        <FeedbackBanner kind="info" message="El simulador no admite guardar ni probar credenciales bancarias." />
      )}
      {!simulatedBank && (serverBlocksTest || serverBlocksEnable) && (
        <FeedbackBanner
          kind="warning"
          message={
            serverBlocksTest
              ? 'Este servidor todavía no está autorizado para conectarse al banco. Puedes guardar los datos; para probar y encender, pide a quien instaló el sistema que lo autorice.'
              : 'Este servidor puede probar la conexión, pero todavía no está autorizado para encender los cobros. Pídeselo a quien instaló el sistema.'
          }
        />
      )}
      {feedback && <FeedbackBanner kind={feedback.kind} message={feedback.text} onDismiss={() => setFeedback(null)} />}

      <ol className="mj-bank-steps">
        <StepRow
          number={1}
          title="Datos del banco"
          done={settings.configured}
          detail={
            settings.configured
              ? `${ENVIRONMENTS[savedEnvironment].label}. Usuario, contraseña, clave y cuenta guardados.`
              : 'Usuario, contraseña, clave y cuenta que te entregó Banco Económico.'
          }
          action={
            open !== 'data' && (
              <button
                type="button"
                className={`mj-btn ${settings.configured ? 'mj-btn-secondary' : 'mj-btn-primary'}`}
                disabled={simulatedBank || busy}
                onClick={() => openStep('data')}
              >
                {settings.configured ? 'Cambiar datos' : 'Cargar datos'}
              </button>
            )
          }
        >
          {open === 'data' && (
            <form ref={formRef} className="mj-bank-form" onSubmit={save} autoComplete="off" noValidate>
              <fieldset className="mj-bank-env">
                <legend className="mj-label">Ambiente</legend>
                {(Object.keys(ENVIRONMENTS) as Environment[]).map((key) => (
                  <label key={key} className={`mj-bank-env-option ${environment === key ? 'is-active' : ''}`}>
                    <input
                      type="radio"
                      name="bank-environment"
                      checked={environment === key}
                      aria-describedby={`bank-env-${key}`}
                      aria-label={ENVIRONMENTS[key].label}
                      onChange={() => {
                        setEnvironment(key);
                        setErrors({});
                      }}
                    />
                    <span>
                      <strong>{ENVIRONMENTS[key].label}</strong>
                      <small id={`bank-env-${key}`}>{ENVIRONMENTS[key].hint}</small>
                    </span>
                  </label>
                ))}
              </fieldset>

              <p className="mj-bank-note">
                {changesEnvironment
                  ? 'Cada ambiente tiene sus propios datos: escribe los cuatro.'
                  : settings.configured
                    ? 'Escribe solo lo que cambia. Lo que dejes vacío se conserva.'
                    : 'Copia los datos tal como te los envió el banco.'}
              </p>

              <div className="mj-bank-fields">
                {SECRET_FIELDS.map(({ key, label, hidden, hint }) => (
                  <TextField
                    key={key}
                    label={label}
                    secret={hidden}
                    hint={hint}
                    error={errors[key]}
                    value={secrets[key]}
                    maxLength={255}
                    placeholder={needsAll ? undefined : 'Guardado'}
                    autoComplete={hidden ? 'new-password' : 'off'}
                    onChange={(value) => setSecrets((current) => ({ ...current, [key]: value }))}
                  />
                ))}
                <TextField
                  label="Código de sucursal (opcional)"
                  value={branch}
                  maxLength={5}
                  hint="Solo si el banco te dio uno."
                  error={errors.branch_code}
                  onChange={setBranch}
                />
              </div>

              <div className="mj-bank-sign">
                {settings.configured && (
                  <p className="mj-bank-note">
                    {settings.enabled
                      ? 'Al guardar se apagan los cobros QR en todas las cajas. Tendrás que probar la conexión y encenderlos de nuevo.'
                      : 'Al guardar tendrás que probar la conexión otra vez.'}
                  </p>
                )}
                {identityField}
                <div className="mj-bank-buttons">
                  <button type="submit" className="mj-btn mj-btn-primary" disabled={busy}>
                    {busy ? 'Guardando…' : 'Guardar datos'}
                  </button>
                  {settings.configured && (
                    <button type="button" className="mj-btn mj-btn-secondary" disabled={busy} onClick={() => openStep(null)}>
                      Cancelar
                    </button>
                  )}
                </div>
              </div>
            </form>
          )}
        </StepRow>

        <StepRow
          number={2}
          title="Probar la conexión"
          done={tested}
          detail={
            tested
              ? `Funcionó el ${testDate}.`
              : testFailed
                ? `Falló el ${testDate}.`
                : 'Comprueba que el banco acepta los datos guardados.'
          }
          action={
            open !== 'test' && (
              <button
                type="button"
                className={`mj-btn ${settings.configured && !tested && open === null ? 'mj-btn-primary' : 'mj-btn-secondary'}`}
                disabled={simulatedBank || busy || !settings.configured || serverBlocksTest}
                onClick={() => openStep('test')}
              >
                {tested || testFailed ? 'Probar de nuevo' : 'Probar conexión'}
              </button>
            )
          }
        >
          {open === 'test' &&
            confirmPanel(
              'Cabana se conectará al banco con los datos guardados. No genera ningún QR ni cobra nada.',
              'Probar ahora',
              testConnection,
            )}
        </StepRow>

        <StepRow
          number={3}
          title="Cobrar con QR en las cajas"
          done={settings.enabled}
          detail={
            settings.enabled
              ? 'Encendido para todas las cajas.'
              : tested
                ? 'Al encenderlo, las cajeras verán el QR como forma de pago.'
                : 'Se puede encender cuando la prueba funcione.'
          }
          action={
            open !== 'enable' && (
              <button
                type="button"
                className={`mj-btn ${tested && !settings.enabled && open === null ? 'mj-btn-primary' : 'mj-btn-secondary'}`}
                disabled={
                  simulatedBank || busy || !settings.configured || serverBlocksEnable || (!settings.enabled && !tested)
                }
                onClick={() => openStep('enable')}
              >
                {settings.enabled ? 'Apagar cobros QR' : 'Encender cobros QR'}
              </button>
            )
          }
        >
          {open === 'enable' &&
            (settings.enabled
              ? confirmPanel(
                  'Las cajas dejarán de generar códigos QR nuevos. Los que ya se generaron se pueden seguir revisando.',
                  'Apagar ahora',
                  toggleEnabled,
                  true,
                )
              : confirmPanel(
                  savedEnvironment === 'production'
                    ? 'Todas las cajas podrán generar códigos QR que cobran dinero de verdad.'
                    : 'Todas las cajas podrán generar códigos QR en el ambiente de pruebas del banco.',
                  'Encender ahora',
                  toggleEnabled,
                ))}
        </StepRow>
      </ol>
    </section>
  );
}
