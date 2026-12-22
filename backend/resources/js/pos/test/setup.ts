import { forgetViews } from '../utils/viewMemory';
import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup, configure } from '@testing-library/react';
import { clearCsrfToken } from '../api/client';
import { setDevModeOverrideForTests } from '../utils/env';

configure({ asyncUtilTimeout: 5000 });

afterEach(() => {
  cleanup();
  forgetViews();
  clearCsrfToken();
  setDevModeOverrideForTests(null);
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});
