/**
 * HTTPS Transactional Mailer (port 443 — works on Render free tier where SMTP is blocked).
 * Supports EMAIL_PROVIDER = 'brevo' | 'resend'.
 * In local development (NODE_ENV !== 'production') with no API key configured,
 * logs the email details (including reset URL) to the server console.
 */
const https = require('https');

function postJson(url, headers, payload) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const parsed = new URL(url);
    const req = https.request(
      {
        hostname: parsed.hostname,
        port: 443,
        path: parsed.pathname + parsed.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          ...headers,
        },
        timeout: 15000,
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (c) => {
          data += c;
        });
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            return resolve({ status: res.statusCode, body: data });
          }
          return reject(new Error(`Email provider HTTP ${res.statusCode}: ${data.slice(0, 200)}`));
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('Email provider request timed out')));
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

async function sendViaBrevo({ apiKey, fromEmail, fromName, to, subject, html, text }) {
  return postJson(
    'https://api.brevo.com/v3/smtp/email',
    { 'api-key': apiKey, Accept: 'application/json' },
    {
      sender: { name: fromName, email: fromEmail },
      to: [{ email: to }],
      subject,
      htmlContent: html,
      textContent: text,
    }
  );
}

async function sendViaResend({ apiKey, fromEmail, fromName, to, subject, html, text }) {
  return postJson(
    'https://api.resend.com/emails',
    { Authorization: `Bearer ${apiKey}` },
    {
      from: `${fromName} <${fromEmail}>`,
      to: [to],
      subject,
      html,
      text,
    }
  );
}

/**
 * Send a transactional email using the configured HTTPS provider.
 * @param {{ to: string, subject: string, html: string, text: string }} opts
 */
async function sendMail({ to, subject, html, text }) {
  const provider = String(process.env.EMAIL_PROVIDER || '').trim().toLowerCase();
  const apiKey = process.env.EMAIL_API_KEY;
  const fromEmail = process.env.EMAIL_FROM || 'no-reply@reefwatch.org';
  const fromName = process.env.EMAIL_FROM_NAME || 'Reefwatch';

  if (!provider || !apiKey) {
    if (process.env.NODE_ENV !== 'production') {
      console.log('\n[Mailer DEV] No EMAIL_PROVIDER/EMAIL_API_KEY configured.');
      console.log(`[Mailer DEV] To: ${to} | Subject: ${subject}`);
      console.log(`[Mailer DEV] Body:\n${text}\n`);
      return { delivered: false, devConsole: true };
    }
    throw new Error('EMAIL_PROVIDER and EMAIL_API_KEY must be configured in production.');
  }

  if (provider === 'brevo') {
    await sendViaBrevo({ apiKey, fromEmail, fromName, to, subject, html, text });
    return { delivered: true, provider: 'brevo' };
  }
  if (provider === 'resend') {
    await sendViaResend({ apiKey, fromEmail, fromName, to, subject, html, text });
    return { delivered: true, provider: 'resend' };
  }

  throw new Error(`Unsupported EMAIL_PROVIDER "${provider}". Expected "brevo" or "resend".`);
}

module.exports = { sendMail };
