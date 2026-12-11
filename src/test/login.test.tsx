import { describe, it, expect, afterEach } from 'vitest'; import { render, screen, cleanup } from '@testing-library/react';
import '../lib/i18n'; import Login from '../pages/Login';
afterEach(cleanup);
describe('Login form', () => { it('renders email, password and a submit button', () => {
  render(<Login />); expect(screen.getByPlaceholderText('Email')).toBeTruthy(); expect(screen.getByPlaceholderText('Password')).toBeTruthy(); expect(screen.getAllByText('Log in').length).toBeGreaterThan(0); }); });
