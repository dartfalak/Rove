export interface PasswordValidationResult {
  isValid: boolean;
  isComplexityValid: boolean;
  passwordsMatch: boolean;
  checks: {
    minLength: boolean;
    uppercase: boolean;
    lowercase: boolean;
    number: boolean;
    special: boolean;
    match: boolean;
  };
  error?: string;
}

export function validateSignupPassword(
  password: string,
  confirmPassword?: string
): PasswordValidationResult {
  const pwd = typeof password === 'string' ? password : '';
  const confirmPwd = typeof confirmPassword === 'string' ? confirmPassword : '';

  const minLength = pwd.length >= 8;
  const uppercase = /[A-Z]/.test(pwd);
  const lowercase = /[a-z]/.test(pwd);
  const number = /[0-9]/.test(pwd);
  const special = /[^A-Za-z0-9\s]/.test(pwd);
  const match = pwd.length > 0 && confirmPwd === pwd;

  const isComplexityValid = minLength && uppercase && lowercase && number && special;
  const isValid = isComplexityValid && match;

  let error: string | undefined;
  if (!isComplexityValid) {
    error = 'Password is invalid. Please choose a stronger password.';
  } else if (!match) {
    error = 'Passwords do not match.';
  }

  return {
    isValid,
    isComplexityValid,
    passwordsMatch: match,
    checks: {
      minLength,
      uppercase,
      lowercase,
      number,
      special,
      match,
    },
    error,
  };
}
