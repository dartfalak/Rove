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

export interface EmailProviderStatus {
  configured: boolean;
  provider: 'smtp' | 'resend' | 'none';
  missingVars: string[];
}

export function getEmailProviderStatus(): EmailProviderStatus {
  const smtpHost = process.env.SMTP_HOST?.trim();
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim();
  const resendKey = process.env.RESEND_API_KEY?.trim();

  if (smtpHost && smtpUser && smtpPass) {
    return { configured: true, provider: 'smtp', missingVars: [] };
  }

  if (resendKey) {
    return { configured: true, provider: 'resend', missingVars: [] };
  }

  const missing: string[] = [];
  if (!smtpHost) missing.push('SMTP_HOST');
  if (!smtpUser) missing.push('SMTP_USER');
  if (!smtpPass) missing.push('SMTP_PASS');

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

  if (status.provider === 'smtp') {
    const host = process.env.SMTP_HOST!.trim();
    const port = Number(process.env.SMTP_PORT || '587');
    const secure =
      process.env.SMTP_SECURE !== undefined
        ? process.env.SMTP_SECURE.toLowerCase() === 'true'
        : port === 465;
    const user = process.env.SMTP_USER!.trim();
    const pass = process.env.SMTP_PASS!;
    const from = process.env.SMTP_FROM?.trim() || `Rove Transport <${user}>`;
    const allowSelfSigned = process.env.SMTP_ALLOW_SELF_SIGNED === 'true';

    const transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: { user, pass },
      ...(allowSelfSigned ? { tls: { rejectUnauthorized: false } } : {}),
    });

    const info = await transporter.sendMail({
      from,
      to: params.toEmail,
      subject: content.subject,
      text: content.text,
      html: content.html,
    });

    return { provider: 'smtp', messageId: info.messageId };
  }

  // Resend HTTPS API provider
  const resendApiKey = process.env.RESEND_API_KEY!.trim();
  const from = process.env.EMAIL_FROM?.trim() || process.env.SMTP_FROM?.trim() || 'Rove Transport <onboarding@resend.dev>';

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

  const data = (await response.json().catch(() => ({}))) as { id?: string; message?: string };
  if (!response.ok) {
    throw new Error(data.message || `Email provider error (HTTP ${response.status}).`);
  }

  return { provider: 'resend', messageId: data.id };
}
