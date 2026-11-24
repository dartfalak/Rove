/**
 * Pakistani Phone Number Validation & Formatting Utility
 * Enforces +92 3XX XXXXXXX format
 */

export interface PhoneValidationResult {
  isValid: boolean;
  formatted: string;
  error?: string;
}

/**
 * Validates whether a phone number is a valid Pakistani mobile number.
 * Must start with +92 and have valid 3XX mobile operator code followed by 7 digits.
 * Accepts input with or without spaces/hyphens as long as it starts with +92.
 */
export function validatePakistaniPhone(phone: string): PhoneValidationResult {
  if (!phone || typeof phone !== 'string') {
    return {
      isValid: false,
      formatted: '',
      error: 'Phone number is required.',
    };
  }

  const trimmed = phone.trim();

  // Must strictly start with +92 country code
  if (!trimmed.startsWith('+92')) {
    return {
      isValid: false,
      formatted: '',
      error: 'Phone number must start with Pakistan country code (+92). Numbers from other countries are not accepted.',
    };
  }

  // Strip spaces and hyphens for strict format analysis
  const stripped = trimmed.replace(/[\s-]/g, '');

  // Must match +92 followed by 3 and 9 digits (total 10 digits after +92)
  // Format: +92 3XX XXXXXXX
  const regex = /^\+92(3\d{2})(\d{7})$/;
  const match = stripped.match(regex);

  if (!match) {
    if (!stripped.startsWith('+923')) {
      return {
        isValid: false,
        formatted: '',
        error: 'Invalid Pakistani mobile number. Mobile numbers must start with +92 3XX (e.g. +92 300 XXXXXXX).',
      };
    }

    const digitsAfter92 = stripped.slice(3);
    if (digitsAfter92.length < 10) {
      return {
        isValid: false,
        formatted: '',
        error: `Phone number is too short (${digitsAfter92.length}/10 digits after +92). Please use format: +92 3XX XXXXXXX.`,
      };
    }

    if (digitsAfter92.length > 10) {
      return {
        isValid: false,
        formatted: '',
        error: `Phone number is too long (${digitsAfter92.length}/10 digits after +92). Please use format: +92 3XX XXXXXXX.`,
      };
    }

    return {
      isValid: false,
      formatted: '',
      error: 'Please enter a valid Pakistani mobile number in +92 3XX XXXXXXX format.',
    };
  }

  const operator = match[1]; // e.g. "300"
  const subscriber = match[2]; // e.g. "1234567"
  const formatted = `+92 ${operator} ${subscriber}`;

  return {
    isValid: true,
    formatted,
  };
}

/**
 * Real-time input formatter that guides the user towards +92 3XX XXXXXXX
 */
export function formatPakistaniPhoneInput(val: string): string {
  if (!val) return '';

  let raw = val.trim();

  // If user enters starting with 03 (common local habit), transform to +92 3
  if (raw.startsWith('03')) {
    raw = '+92 3' + raw.slice(2);
  } else if (raw.startsWith('923')) {
    raw = '+92 3' + raw.slice(3);
  } else if (!raw.startsWith('+')) {
    raw = '+92 ' + raw.replace(/^0+/, '');
  }

  // Ensure prefix is +92
  let digits = raw.replace(/\D/g, ''); // all numbers
  // if starts with 92, take digits after 92
  if (digits.startsWith('92')) {
    digits = digits.slice(2);
  }

  // Cap at 10 mobile digits (3XX + 7 digits)
  digits = digits.slice(0, 10);

  if (digits.length === 0) {
    return '+92 ';
  }

  if (digits.length <= 3) {
    return `+92 ${digits}`;
  }

  return `+92 ${digits.slice(0, 3)} ${digits.slice(3)}`;
}

/**
 * Converts a valid Pakistani mobile number into canonical E.164 format (+923XXXXXXXXX)
 * for SMS gateway delivery and exact phone binding.
 */
export function toPakistaniE164(phone: string): string | null {
  const result = validatePakistaniPhone(phone);
  if (!result.isValid) return null;
  return result.formatted.replace(/\s+/g, '');
}

