import { createConnection, type Socket } from 'node:net';
import { connect as createTlsConnection } from 'node:tls';

export interface SmtpSendParams {
  host: string;
  port: number;
  user?: string;
  pass?: string;
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  timeoutMs?: number;
}

function readSmtpResponse(socket: Socket, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`SMTP response timeout after ${timeoutMs}ms`));
    }, timeoutMs);

    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      // Check last complete line for "XYZ " (space at index 3 indicates end of multiline reply)
      for (let i = lines.length - 2; i >= 0; i -= 1) {
        const line = lines[i] ?? '';
        if (/^\d{3} /.test(line)) {
          cleanup();
          resolve(buffer);
          return;
        }
      }
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      reject(new Error('SMTP connection closed unexpectedly'));
    };

    const cleanup = () => {
      clearTimeout(timer);
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('close', onClose);
    };

    socket.on('data', onData);
    socket.once('error', onError);
    socket.once('close', onClose);
  });
}

async function sendCommand(socket: Socket, cmd: string, expectPrefix: string, timeoutMs: number): Promise<string> {
  socket.write(`${cmd}\r\n`);
  const res = await readSmtpResponse(socket, timeoutMs);
  if (!res.trimStart().startsWith(expectPrefix)) {
    throw new Error(`SMTP error for "${cmd.split(' ')[0]}": ${res.trim()}`);
  }
  return res;
}

function extractEnvelopeAddress(raw: string): string {
  const match = raw.match(/<([^>]+)>/);
  return (match?.[1] ?? raw).trim();
}

function formatFromHeader(raw: string): string {
  const trimmed = raw.trim();
  return /<[^>]+>/.test(trimmed) ? trimmed : `<${trimmed}>`;
}

function upgradeToStartTls(socket: Socket, host: string, timeoutMs: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`SMTP STARTTLS handshake timeout after ${timeoutMs}ms`));
      }
    }, timeoutMs);

    const tlsSocket = createTlsConnection(
      { socket, servername: host },
      () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(tlsSocket);
        }
      },
    );

    tlsSocket.once('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
  });
}

export async function sendSmtpMail(params: SmtpSendParams): Promise<string> {
  const timeoutMs = params.timeoutMs ?? 10_000;
  let socket: Socket =
    params.port === 465
      ? createTlsConnection({ host: params.host, port: params.port, servername: params.host })
      : createConnection({ host: params.host, port: params.port });

  try {
    const greeting = await readSmtpResponse(socket, timeoutMs);
    if (!greeting.startsWith('220')) {
      throw new Error(`Unexpected SMTP greeting: ${greeting.trim()}`);
    }

    const ehloReply = await sendCommand(socket, 'EHLO operixbd.local', '250', timeoutMs);

    if (params.port !== 465 && /\bSTARTTLS\b/i.test(ehloReply)) {
      await sendCommand(socket, 'STARTTLS', '220', timeoutMs);
      socket = await upgradeToStartTls(socket, params.host, timeoutMs);
      await sendCommand(socket, 'EHLO operixbd.local', '250', timeoutMs);
    }

    if (params.user && params.pass) {
      const token = Buffer.from(`\0${params.user}\0${params.pass}`, 'utf8').toString('base64');
      await sendCommand(socket, `AUTH PLAIN ${token}`, '235', timeoutMs);
    }

    await sendCommand(socket, `MAIL FROM:<${extractEnvelopeAddress(params.from)}>`, '250', timeoutMs);
    await sendCommand(socket, `RCPT TO:<${extractEnvelopeAddress(params.to)}>`, '250', timeoutMs);
    await sendCommand(socket, 'DATA', '354', timeoutMs);

    const boundary = `opx-${Date.now()}`;
    const dotStuff = (raw: string) => raw.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
    const mimeBody = [
      `From: ${formatFromHeader(params.from)}`,
      `To: <${extractEnvelopeAddress(params.to)}>`,
      `Subject: ${params.subject.replace(/[\r\n]/g, ' ')}`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=utf-8',
      '',
      dotStuff(params.text),
      '',
      `--${boundary}`,
      'Content-Type: text/html; charset=utf-8',
      '',
      dotStuff(params.html),
      '',
      `--${boundary}--`,
      '.',
    ].join('\r\n');

    const dataRes = await sendCommand(socket, mimeBody, '250', timeoutMs);
    socket.write('QUIT\r\n');
    return dataRes.trim();
  } finally {
    socket.destroy();
  }
}
