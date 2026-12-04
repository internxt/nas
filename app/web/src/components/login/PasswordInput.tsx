import { Eye, EyeSlash } from '@phosphor-icons/react';
import { InputHTMLAttributes, useState } from 'react';
import { useTranslation } from 'react-i18next';

interface PasswordInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'className'> {
  hasError?: boolean;
}

export default function PasswordInput({ hasError, ...inputProps }: Readonly<PasswordInputProps>) {
  const { t } = useTranslation();
  const [showPassword, setShowPassword] = useState(false);

  return (
    <div className="relative flex-1">
      <input
        {...inputProps}
        type={showPassword ? 'text' : 'password'}
        className={hasError ? 'inxt-input input-error' : 'inxt-input input-primary'}
      />
      <button
        type="button"
        onClick={() => setShowPassword(!showPassword)}
        aria-label={showPassword ? t('login.hidePassword') : t('login.showPassword')}
        className="absolute right-4 top-1/2 flex -translate-y-1/2 cursor-pointer items-center justify-center text-gray-100"
      >
        {showPassword ? <Eye className="h-6 w-6" /> : <EyeSlash className="h-6 w-6" />}
      </button>
    </div>
  );
}
