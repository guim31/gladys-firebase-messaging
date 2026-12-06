// -----------------------------------------------------------------------------
// The one function that talks to the network: an HTTPS POST on node:https,
// with a deadline on the whole exchange. Redirects are not followed.
//
// A network error says whether the request may have reached the server
// (`error.sent`): before the body was handed to the socket (DNS, refused
// connection, TLS), the message surely did not leave; after it, it may have
// been delivered, and it is never sent again.
//
// The clients take this function as a parameter: the tests replace it with an
// in-memory Google (test/helpers/fakeGoogle.js).
// (Adapted from guim31/gladys-llamalab-automate.)
// -----------------------------------------------------------------------------

import https from 'node:https';

// Google answers small JSON documents: anything bigger is not it.
const MAX_BODY_BYTES = 256 * 1024;

/**
 * @param {string} url absolute https URL
 * @param {object} options
 * @param {string} options.body the request body, already encoded
 * @param {Record<string, string>} [options.headers]
 * @param {number} [options.timeoutMs]
 * @returns {Promise<{ status: number, headers: Record<string, string>, body: string }>}
 */
export function httpPost(url, { body, headers = {}, timeoutMs = 10_000 }) {
  const payload = Buffer.from(body, 'utf8');
  return new Promise((resolve, reject) => {
    let sent = false;
    const fail = (error) => {
      error.sent = sent;
      reject(error);
    };
    const request = https.request(
      new URL(url),
      {
        method: 'POST',
        headers: { accept: 'application/json', ...headers, 'content-length': payload.length },
        timeout: timeoutMs,
      },
      (response) => {
        const chunks = [];
        let size = 0;
        response.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX_BODY_BYTES) {
            request.destroy(new Error('Response too large'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
        response.on('error', fail);
      },
    );
    const timeOut = () => {
      const error = new Error(`Timed out after ${timeoutMs} ms`);
      error.code = 'ETIMEDOUT';
      request.destroy(error);
    };
    // `timeout` only bounds the idle time between two packets: this one bounds it all.
    const deadline = setTimeout(timeOut, timeoutMs);
    deadline.unref?.();
    request.on('finish', () => {
      sent = true;
    });
    request.on('close', () => clearTimeout(deadline));
    request.on('timeout', timeOut);
    request.on('error', fail);
    request.end(payload);
  });
}
