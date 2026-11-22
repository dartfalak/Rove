import nodemailer from 'nodemailer';

export class EmailConfigurationError extends Error {
  statusCode = 503;
  missingVars: string[];

  constructor(message: string, missingVars: string[]) {
    super(message);
    this.name = 'EmailConfigurationError';
    this.missingVars = missingVars;
  }
}

export class EmailDeliveryError extends Error {
  statusCode = 502;
  provider: 'smtp' | 'resend';

  constructor(message: string, provider: 'smtp' | 'resend') {
    super(message);
    this.name = 'EmailDeliveryError';
    this.provider = provider;
  }
}

export interface EmailProviderStatus {
  configured: boolean;
  provider: 'smtp' | 'resend' | 'none';
  missingVars: string[];
}

interface ResolvedSmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  requireTLS: boolean;
  user: string;
  pass: string;
  from: string;
  allowSelfSigned: boolean;
}

function firstNonEmptyEnv(...names: string[]): string | undefined {
  for (const name of names) {
    const val = process.env[name]?.trim();
    if (val) return val;
  }
  return undefined;
}

function resolveSmtpConfig(): ResolvedSmtpConfig | null {
  const gmailUser = firstNonEmptyEnv('GMAIL_USER');
  const gmailPass = firstNonEmptyEnv('GMAIL_APP_PASSWORD');

  const host =
    firstNonEmptyEnv('SMTP_HOST', 'EMAIL_HOST', 'MAIL_HOST') ||
    (gmailUser && gmailPass ? 'smtp.gmail.com' : undefined);
  const user = firstNonEmptyEnv('SMTP_USER', 'EMAIL_USER', 'MAIL_USER', 'GMAIL_USER');
  const pass = firstNonEmptyEnv('SMTP_PASS', 'EMAIL_PASS', 'MAIL_PASS', 'GMAIL_APP_PASSWORD');

  if (!host || !user || !pass) {
    return null;
  }

  const rawPort = firstNonEmptyEnv('SMTP_PORT', 'EMAIL_PORT', 'MAIL_PORT');
  const defaultPort = host === 'smtp.gmail.com' && gmailUser && gmailPass && !rawPort ? 465 : 587;
  const parsedPort = rawPort ? Number(rawPort) : defaultPort;
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 587;

  const rawSecure = firstNonEmptyEnv('SMTP_SECURE', 'EMAIL_SECURE', 'MAIL_SECURE');
  // Port 465 uses implicit TLS; Port 587 uses STARTTLS (secure must be false to avoid TLS handshake mismatch)
  let secure = rawSecure !== undefined ? rawSecure.toLowerCase() === 'true' : port === 465;
  let requireTLS = false;
  if (port === 587 && secure) {
    secure = false;
    requireTLS = true;
  } else if (port === 465 && !secure && rawSecure === undefined) {
    secure = true;
  }

  const from =
    firstNonEmptyEnv('SMTP_FROM', 'EMAIL_FROM', 'MAIL_FROM') ||
    `Rove Campus Transport <${user}>`;
  const allowSelfSigned = process.env.SMTP_ALLOW_SELF_SIGNED === 'true';

  return {
    host,
    port,
    secure,
    requireTLS,
    user,
    pass,
    from,
    allowSelfSigned,
  };
}

export function getEmailProviderStatus(): EmailProviderStatus {
  const smtp = resolveSmtpConfig();
  if (smtp) {
    return { configured: true, provider: 'smtp', missingVars: [] };
  }

  const resendKey = firstNonEmptyEnv('RESEND_API_KEY');
  if (resendKey) {
    return { configured: true, provider: 'resend', missingVars: [] };
  }

  const missing: string[] = [];
  if (!firstNonEmptyEnv('SMTP_HOST', 'EMAIL_HOST', 'MAIL_HOST', 'GMAIL_USER')) {
    missing.push('SMTP_HOST');
  }
  if (!firstNonEmptyEnv('SMTP_USER', 'EMAIL_USER', 'MAIL_USER', 'GMAIL_USER')) {
    missing.push('SMTP_USER');
  }
  if (!firstNonEmptyEnv('SMTP_PASS', 'EMAIL_PASS', 'MAIL_PASS', 'GMAIL_APP_PASSWORD')) {
    missing.push('SMTP_PASS');
  }

  return {
    configured: false,
    provider: 'none',
    missingVars: missing,
  };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildOtpEmailContent(params: { otp: string; recipientName?: string }) {
  const cleanOtp = params.otp.trim();
  const safeName = params.recipientName ? escapeHtml(params.recipientName.trim()) : '';

  const text = [
    'Welcome to Rove!',
    '',
    'Thank you for registering. Please use the following verification code to verify your email address:',
    '',
    cleanOtp,
    '',
    'This code expires in 5 minutes. If you did not request this code, you can ignore this email.',
  ].join('\n');

  const html = `
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Verify Your Rove Account</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background-color:#ffffff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;">
            <tr>
              <td style="background:linear-gradient(135deg,#1e293b,#312e81);padding:24px 28px;text-align:left;">
                <div style="font-size:22px;font-weight:800;letter-spacing:-0.02em;color:#ffffff;">Rove</div>
                <div style="font-size:12px;color:#cbd5e1;margin-top:4px;">University Pick &amp; Drop Transportation Platform</div>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <h1 style="margin:0 0 12px 0;font-size:20px;font-weight:800;color:#0f172a;">
                  Welcome to Rove!${safeName ? ` ${safeName}` : ''}
                </h1>
                <p style="margin:0 0 20px 0;font-size:14px;line-height:1.6;color:#334155;">
                  Thank you for registering. Please use the following verification code to verify your email address:
                </p>
                <div style="margin:24px 0;padding:18px 20px;background-color:#f8fafc;border:1px solid #cbd5e1;border-radius:12px;text-align:center;">
                  <span style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:32px;font-weight:800;letter-spacing:0.35em;color:#1d4ed8;display:inline-block;padding-left:0.35em;">${escapeHtml(cleanOtp)}</span>
                </div>
                <p style="margin:0;font-size:13px;line-height:1.6;color:#475569;">
                  This code expires in <strong>5 minutes</strong>. If you did not request this code, you can ignore this email.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 28px;background-color:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
                © 2026 Rove • Your campus. Your ride
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`.trim();

  return {
    subject: 'Verify Your Rove Account',
    text,
    html,
  };
}

function classifySmtpError(err: any): string {
  const code = String(err?.code || '');
  const responseCode = Number(err?.responseCode || 0);
  const rawMsg = String(err?.message || '');

  if (code === 'EAUTH' || responseCode === 535 || responseCode === 534) {
    return 'Email server authentication failed. Verify SMTP_USER and SMTP_PASS (use a Gmail App Password if using Gmail).';
  }
  if (responseCode === 550 || responseCode === 553 || responseCode === 554) {
    return 'Email server rejected the sender or recipient address. Check SMTP_FROM verification and the entered email.';
  }
  if (code === 'ENOTFOUND' || code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || code === 'ESOCKET') {
    return 'Could not connect to the configured SMTP mail server. Verify SMTP_HOST and SMTP_PORT.';
  }
  if (/tls|ssl|certificate|wrong version number/i.test(rawMsg)) {
    return 'Secure TLS connection to the email server failed. Verify SMTP_PORT (587 with SMTP_SECURE=false, or 465 with SMTP_SECURE=true).';
  }
  return 'Email delivery was rejected by the SMTP mail server. Please check server email configuration and try again.';
}

export async function sendVerificationOtpEmail(params: {
  toEmail: string;
  otp: string;
  recipientName?: string;
}): Promise<{ provider: 'smtp' | 'resend'; messageId?: string }> {
  const status = getEmailProviderStatus();
  if (!status.configured) {
    throw new EmailConfigurationError(
      `Email delivery service is not configured. Missing environment variables: ${status.missingVars.join(', ')} (or configure RESEND_API_KEY).`,
      status.missingVars
    );
  }

  const content = buildOtpEmailContent({
    otp: params.otp,
    recipientName: params.recipientName,
  });

  const smtpConfig = resolveSmtpConfig();
  if (smtpConfig) {
    const transporter = nodemailer.createTransport({
      host: smtpConfig.host,
      port: smtpConfig.port,
      secure: smtpConfig.secure,
      ...(smtpConfig.requireTLS ? { requireTLS: true } : {}),
      auth: { user: smtpConfig.user, pass: smtpConfig.pass },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
      ...(smtpConfig.allowSelfSigned ? { tls: { rejectUnauthorized: false } } : {}),
    });

    try {
      const info = await transporter.sendMail({
        from: smtpConfig.from,
        to: params.toEmail,
        subject: content.subject,
        text: content.text,
        html: content.html,
      });

      if (Array.isArray(info.rejected) && info.rejected.length > 0) {
        console.error('[emailService] SMTP rejected recipients:', {
          rejected: info.rejected,
          response: info.response,
        });
        throw new EmailDeliveryError(
          'Email server rejected the recipient address. Please verify the email address and sender configuration.',
          'smtp'
        );
      }

      console.log(
        `[emailService] OTP email sent via SMTP (${smtpConfig.host}:${smtpConfig.port}) to ${params.toEmail}, messageId=${info.messageId}`
      );
      return { provider: 'smtp', messageId: info.messageId };
    } catch (err: any) {
      if (err instanceof EmailDeliveryError) {
        throw err;
      }
      console.error('[emailService] SMTP delivery error:', {
        host: smtpConfig.host,
        port: smtpConfig.port,
        secure: smtpConfig.secure,
        code: err?.code,
        responseCode: err?.responseCode,
        command: err?.command,
        message: err?.message,
      });
      throw new EmailDeliveryError(classifySmtpError(err), 'smtp');
    }
  }

  // Resend HTTPS API provider
  const resendApiKey = firstNonEmptyEnv('RESEND_API_KEY')!;
  const from =
    firstNonEmptyEnv('EMAIL_FROM', 'RESEND_FROM', 'SMTP_FROM', 'MAIL_FROM') ||
    'Rove Transport <onboarding@resend.dev>';

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [params.toEmail],
      subject: content.subject,
      text: content.text,
      html: content.html,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    id?: string;
    message?: string;
    name?: string;
  };
  if (!response.ok) {
    console.error('[emailService] Resend API rejected email:', {
      status: response.status,
      name: data.name,
      message: data.message,
      from,
    });
    if (response.status === 401) {
      throw new EmailDeliveryError(
        'Email provider authentication failed. Check RESEND_API_KEY configuration.',
        'resend'
      );
    }
    if (response.status === 403 || data.name === 'validation_error') {
      throw new EmailDeliveryError(
        data.message ||
          'Email sender verification required by Resend. Set EMAIL_FROM to a verified domain address.',
        'resend'
      );
    }
    throw new EmailDeliveryError(
      data.message || `Email provider rejected request (HTTP ${response.status}).`,
      'resend'
    );
  }

  console.log(
    `[emailService] OTP email sent via Resend to ${params.toEmail}, id=${data.id}`
  );
  return { provider: 'resend', messageId: data.id };
}
