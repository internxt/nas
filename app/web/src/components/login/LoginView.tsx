import { Button } from '@internxt/ui';
import { WarningCircle } from '@phosphor-icons/react';
import { FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, api } from '../../api';
import { AppState } from '../../types';
import InternxtLogo from '../InternxtLogo';
import AnimatedBackground from './AnimatedBackground';
import PasswordInput from './PasswordInput';

// drive-web's SignInView and LogIn, without sign up, Turnstile or redirections.
export default function LoginView({ onLoggedIn }: Readonly<{ onLoggedIn: (state: AppState) => void }>) {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [showTwoFactor, setShowTwoFactor] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const onEmailChange = (value: string) => {
    setEmail(value);
    setShowTwoFactor(false);
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setIsLoggingIn(true);
    try {
      onLoggedIn(await api<AppState>('POST', 'api/login', { email, password, twoFactorCode }));
    } catch (error) {
      if (error instanceof ApiError && error.code === 'two-factor-required') {
        setShowTwoFactor(true);
        setLoginError(null);
      } else {
        setLoginError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden dark:bg-[#0A0F1C]">
      <AnimatedBackground />

      <div className="relative z-20 flex shrink-0 flex-row justify-center py-10 sm:justify-center">
        <InternxtLogo className="h-auto w-28 text-gray-100" />
      </div>

      <div className="relative z-10 flex h-full flex-col items-center justify-center">
        <div
          className="rounded-2xl bg-white dark:border-gray-5 dark:bg-gray-1"
          style={{ boxShadow: '0 32px 40px 0 rgba(0, 0, 0, 0.08)' }}
        >
          <div className="flex h-fit w-[360px] flex-col items-center justify-center space-y-5 px-8 py-10">
            <h1 className="text-3xl font-medium dark:text-white">{t('login.title')}</h1>

            <form className="flex w-full flex-col space-y-2" onSubmit={onSubmit} noValidate>
              <label htmlFor="email">{t('login.email')}</label>
              <input
                id="email"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(event) => onEmailChange(event.target.value)}
                className={loginError ? 'inxt-input input-error' : 'inxt-input input-primary'}
              />
              <label htmlFor="password">{t('login.password')}</label>
              <PasswordInput
                id="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                hasError={Boolean(loginError)}
              />

              {showTwoFactor && (
                <PasswordInput
                  placeholder={t('login.twoFactorPlaceholder')}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  autoFocus
                  value={twoFactorCode}
                  onChange={(event) => setTwoFactorCode(event.target.value)}
                />
              )}

              {loginError && (
                <div className="flex flex-row items-start pt-1" role="alert">
                  <div className="flex h-5 flex-row items-center">
                    <WarningCircle weight="fill" className="mr-1 h-4 text-red" />
                  </div>
                  <span className="font-base w-56 text-sm text-red">{loginError}</span>
                </div>
              )}
              <Button
                type="submit"
                loading={isLoggingIn}
                variant="primary"
                className="disabled:!bg-primary disabled:!text-white"
              >
                {isLoggingIn ? t('login.decrypting') : t('login.submit')}
              </Button>
            </form>

            <a
              href="https://drive.internxt.com/recovery-link"
              target="_blank"
              rel="noopener noreferrer"
              className="w-full cursor-pointer appearance-none text-center font-medium text-primary no-underline hover:text-primary focus:text-primary-dark"
            >
              {t('login.forgotPassword')}
            </a>
          </div>
        </div>
      </div>

      <div className="relative z-10 flex shrink-0 flex-col items-center justify-center space-x-0 space-y-2 py-8 text-gray-80 dark:text-gray-10 sm:flex-row sm:space-x-8 sm:space-y-0">
        <a href="https://internxt.com/legal" target="_blank" rel="noopener noreferrer" className="auth-footer-link">
          {t('login.terms')}
        </a>
        <a href="https://help.internxt.com" target="_blank" rel="noopener noreferrer" className="auth-footer-link">
          {t('login.help')}
        </a>
      </div>
    </div>
  );
}
