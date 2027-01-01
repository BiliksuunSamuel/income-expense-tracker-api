import { EmailRequest } from 'src/dtos/notification/email.request.dto';

/// The sign-in and reset code email. "10 minutes" is `UserOtpPolicy.ttlMs`.
export function codeEmail(to: string, code: string): EmailRequest {
  const words = [
    `${code} is your IE Tracker code.`,
    "It expires in 10 minutes. Don't share it with anyone.",
    "If you didn't ask for it, you can ignore this email.",
  ];
  const [, expiry, ignore] = words;
  return {
    to,
    subject: 'Your IE Tracker code',
    text: words.join(' '),
    html: `<div style="background:#f5f5f5;color:#1a1a1a;font-family:Arial,sans-serif;padding:24px">
<p style="font-size:32px;font-weight:bold;letter-spacing:4px;margin:0 0 8px">${code}</p>
<p>is your IE Tracker code.</p>
<p>${expiry}</p>
<p>${ignore}</p>
</div>`,
  };
}
