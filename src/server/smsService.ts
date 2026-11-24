export class SmsConfigurationError extends Error {
  statusCode = 503;
  missingVars: string[];

  constructor(message: string, missingVars: string[]) {
    super(message);
    this.name = 'SmsConfigurationError';
    this.missingVars = missingVars;
  }
}

export class SmsDeliveryError extends Error {
  statusCode = 502;
  provider = 'twilio' as const;
  providerCode?: number;

  constructor(message: string, providerCode?: number) {
    super(message);
    this.name = 'SmsDeliveryError';
    this.providerCode = providerCode;
  }
}

export interface SmsProviderStatus {
  configured: boolean;
  provider: 'twilio' | 'none';
  missingVars: string[];
}

interface TwilioConfig {
  accountSid: string;
  authToken: string;
  fromPhoneNumber?: string;
  messagingServiceSid?: string;
  apiBaseUrl: string;
}

function firstNonEmptyEnv(...names: string[]): string | undefined {
  for (const name of names) {
    const val = process.env[name]?.trim();
    if (val) return val;
  }
  return undefined;
}

function resolveTwilioApiBaseUrl(): string {
  // Production always uses official Twilio REST endpoint.
  // Isolated automated test runs (NODE_ENV=test) may point to a local 127.0.0.1 HTTP harness.
  if (process.env.NODE_ENV === 'test') {
    const testUrl = firstNonEmptyEnv('TWILIO_API_BASE_URL');
    if (testUrl) {
      try {
        const parsed = new URL(testUrl);
        if (parsed.hostname === '127.0.0.1' && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) {
          return parsed.origin;
        }
      } catch {
        // Fall through to official endpoint
      }
    }
  }
  return 'https://api.twilio.com';
}

function resolveTwilioConfig(): TwilioConfig | null {
  const accountSid = firstNonEmptyEnv('TWILIO_ACCOUNT_SID');
  const authToken = firstNonEmptyEnv('TWILIO_AUTH_TOKEN');
  const fromPhoneNumber = firstNonEmptyEnv('TWILIO_PHONE_NUMBER');
  const messagingServiceSid = firstNonEmptyEnv('TWILIO_MESSAGING_SERVICE_SID');

  if (!accountSid || !authToken || (!fromPhoneNumber && !messagingServiceSid)) {
    return null;
  }

  return {
    accountSid,
    authToken,
    fromPhoneNumber,
    messagingServiceSid,
    apiBaseUrl: resolveTwilioApiBaseUrl(),
  };
}

export function getSmsProviderStatus(): SmsProviderStatus {
  const config = resolveTwilioConfig();
  if (config) {
    return { configured: true, provider: 'twilio', missingVars: [] };
  }

  const missingVars: string[] = [];
  if (!firstNonEmptyEnv('TWILIO_ACCOUNT_SID')) {
    missingVars.push('TWILIO_ACCOUNT_SID');
  }
  if (!firstNonEmptyEnv('TWILIO_AUTH_TOKEN')) {
    missingVars.push('TWILIO_AUTH_TOKEN');
  }
  if (!firstNonEmptyEnv('TWILIO_PHONE_NUMBER') && !firstNonEmptyEnv('TWILIO_MESSAGING_SERVICE_SID')) {
    missingVars.push('TWILIO_PHONE_NUMBER (or TWILIO_MESSAGING_SERVICE_SID)');
  }

  return {
    configured: false,
    provider: 'none',
    missingVars,
  };
}

function maskPhone(phoneE164: string): string {
  if (phoneE164.length <= 6) return '***';
  return `${phoneE164.slice(0, 4)}****${phoneE164.slice(-4)}`;
}

function classifyTwilioError(status: number, data: { code?: number; message?: string }): string {
  const code = Number(data?.code || 0);
  const rawMessage = String(data?.message || '');

  if (status === 401 || code === 20003) {
    return 'SMS provider authentication failed. Please verify TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN.';
  }
  if (code === 21408) {
    return 'SMS delivery to Pakistan (+92) is not enabled on the Twilio account. Enable Pakistan Geo-Permissions in Twilio Console.';
  }
  if (code === 21608) {
    return 'Twilio trial account can only send SMS to verified caller IDs. Upgrade the Twilio account or verify this recipient number.';
  }
  if (code === 21211 || code === 21614) {
    return 'The entered Pakistani phone number cannot receive SMS. Please verify the number and try again.';
  }
  if (code === 21606 || code === 21612 || code === 21704) {
    return 'SMS sender configuration error. Please check TWILIO_PHONE_NUMBER or TWILIO_MESSAGING_SERVICE_SID.';
  }
  if (rawMessage) {
    return `SMS delivery failed: ${rawMessage}`;
  }
  return `SMS gateway rejected the request (HTTP ${status}). Please try again later.`;
}

export async function sendVerificationOtpSms(params: {
  toPhoneE164: string;
  otp: string;
}): Promise<{ provider: 'twilio'; messageSid?: string }> {
  const config = resolveTwilioConfig();
  if (!config) {
    const status = getSmsProviderStatus();
    throw new SmsConfigurationError(
      `SMS verification service is not configured. Missing environment variables: ${status.missingVars.join(', ')}.`,
      status.missingVars
    );
  }

  const endpoint = `${config.apiBaseUrl}/2010-04-01/Accounts/${encodeURIComponent(config.accountSid)}/Messages.json`;
  const basicAuth = Buffer.from(`${config.accountSid}:${config.authToken}`).toString('base64');

  const formParams = new URLSearchParams();
  formParams.set('To', params.toPhoneE164);
  if (config.messagingServiceSid) {
    formParams.set('MessagingServiceSid', config.messagingServiceSid);
  } else if (config.fromPhoneNumber) {
    formParams.set('From', config.fromPhoneNumber);
  }
  formParams.set(
    'Body',
    `Your Rove verification code is ${params.otp.trim()}. It expires in 5 minutes. Do not share this code with anyone.`
  );

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: formParams.toString(),
      signal: AbortSignal.timeout(15000),
    });
  } catch (networkErr: any) {
    console.error('[smsService] Network failure calling Twilio API:', {
      to: maskPhone(params.toPhoneE164),
      message: networkErr?.message,
    });
    throw new SmsDeliveryError('Could not connect to the Twilio SMS gateway. Please try again.');
  }

  const payload = (await response.json().catch(() => ({}))) as {
    sid?: string;
    code?: number;
    message?: string;
    status?: string;
  };

  if (!response.ok) {
    console.error('[smsService] Twilio API rejected SMS:', {
      httpStatus: response.status,
      twilioCode: payload.code,
      message: payload.message,
      to: maskPhone(params.toPhoneE164),
    });
    throw new SmsDeliveryError(classifyTwilioError(response.status, payload), payload.code);
  }

  console.log(
    `[smsService] OTP SMS queued via Twilio to ${maskPhone(params.toPhoneE164)}, sid=${payload.sid || 'unknown'}`
  );
  return { provider: 'twilio', messageSid: payload.sid };
}
