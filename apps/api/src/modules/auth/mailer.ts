import nodemailer from "nodemailer";

export interface SendVerificationEmailParams {
  toEmail: string;
  fullName: string;
  shopName: string;
  verificationUrl: string;
}

export interface SendEmailResult {
  sent: boolean;
  reason?: string;
}

function getSmtpConfig() {
  const host = process.env["SMTP_HOST"]?.trim();
  const port = Number(process.env["SMTP_PORT"] ?? 465);
  const secureRaw = process.env["SMTP_SECURE"]?.trim().toLowerCase();
  const secure = secureRaw ? secureRaw === "true" : port === 465;
  const user = process.env["SMTP_USER"]?.trim();
  const pass = process.env["SMTP_APP_PASSWORD"]?.trim();
  const from = process.env["EMAIL_FROM"]?.trim() || user;

  if (!host || !user || !pass || !from) {
    return null;
  }
  return { host, port, secure, user, pass, from };
}

export async function sendVerificationEmail(
  params: SendVerificationEmailParams
): Promise<SendEmailResult> {
  const config = getSmtpConfig();
  if (!config) {
    return { sent: false, reason: "SMTP credentials are not configured in .env" };
  }

  try {
    const transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: {
        user: config.user,
        pass: config.pass
      }
    });

    await transporter.sendMail({
      from: config.from,
      to: params.toEmail,
      subject: `Verify your M.U.N.I.M.J.I. account for ${params.shopName}`,
      text: [
        `Hello ${params.fullName},`,
        "",
        `Welcome to M.U.N.I.M.J.I. (Journal Intelligence)! Click the link below to verify your email for ${params.shopName}:`,
        params.verificationUrl,
        "",
        "This link is valid for 24 hours. If you did not sign up for M.U.N.I.M.J.I., please ignore this email."
      ].join("\n"),
      html: `
        <div style="font-family:system-ui,-apple-system,sans-serif;max-width:520px;margin:24px auto;padding:24px;border:1px solid #e5e7eb;border-radius:16px;background:#ffffff;color:#111827;">
          <h2 style="margin:0 0 6px;color:#0f766e;">Welcome to M.U.N.I.M.J.I.</h2>
          <p style="margin:0 0 14px;font-size:12px;color:#6b7280;">Multilingual Utility for Natural Interpretation and Money Management · Journal Intelligence</p>
          <p style="margin:0 0 12px;line-height:1.5;">Hi <strong>${escapeHtml(params.fullName)}</strong>,</p>
          <p style="margin:0 0 20px;line-height:1.5;">Verify your email address to activate <strong>${escapeHtml(params.shopName)}</strong> on M.U.N.I.M.J.I.</p>
          <a href="${escapeHtml(params.verificationUrl)}" style="display:inline-block;padding:12px 20px;border-radius:10px;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:600;">Verify Email Address</a>
          <p style="margin:20px 0 0;font-size:12px;color:#6b7280;word-break:break-all;">Or open: ${escapeHtml(params.verificationUrl)}</p>
        </div>
      `
    });

    return { sent: true };
  } catch (err) {
    return {
      sent: false,
      reason: err instanceof Error ? err.message : "Failed to dispatch verification email"
    };
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
