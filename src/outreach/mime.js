/*
 * Builds an RFC 2822 message (text body + optional PDF attachment) and
 * returns it base64url-encoded, as the Gmail API expects in `raw`.
 * Header values are checked for CR/LF so nothing can inject extra headers.
 */

function assertHeaderSafe(name, value) {
    if (/[\r\n]/.test(String(value ?? ''))) {
        throw new Error(`Invalid ${name}: line breaks are not allowed in headers`);
    }
}

function encodeWord(text) {
    // RFC 2047: always encode, so non-ASCII (₹, names) is safe.
    return `=?UTF-8?B?${Buffer.from(String(text), 'utf8').toString('base64')}?=`;
}

function wrap76(base64) {
    return base64.replace(/.{1,76}/g, line => `${line}\r\n`).trimEnd();
}

function formatAddress({ name, email }) {
    assertHeaderSafe('address', email);
    if (!/^[^\s@<>",]+@[^\s@<>",]+\.[^\s@<>",]+$/.test(email)) {
        throw new Error(`Invalid email address: ${email}`);
    }
    return name ? `${encodeWord(name)} <${email}>` : email;
}

export function buildRawEmail({ from, to, subject, text, attachment, inReplyTo, references }) {
    assertHeaderSafe('subject', subject);
    assertHeaderSafe('inReplyTo', inReplyTo);
    assertHeaderSafe('references', references);

    const boundary = `career-agent-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    const headers = [
        `From: ${formatAddress(from)}`,
        `To: ${formatAddress(to)}`,
        `Subject: ${encodeWord(subject)}`,
        'MIME-Version: 1.0'
    ];

    if (inReplyTo) headers.push(`In-Reply-To: ${inReplyTo}`);
    if (references) headers.push(`References: ${references}`);

    const textPart = [
        'Content-Type: text/plain; charset="UTF-8"',
        'Content-Transfer-Encoding: base64',
        '',
        wrap76(Buffer.from(text, 'utf8').toString('base64'))
    ].join('\r\n');

    let body;

    if (attachment) {
        const fileName = String(attachment.fileName || 'CV.pdf').replace(/["\r\n\\]/g, '_');
        headers.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);
        body = [
            `--${boundary}`,
            textPart,
            `--${boundary}`,
            `Content-Type: ${attachment.mimeType || 'application/pdf'}; name="${fileName}"`,
            `Content-Disposition: attachment; filename="${fileName}"`,
            'Content-Transfer-Encoding: base64',
            '',
            wrap76(Buffer.from(attachment.content).toString('base64')),
            `--${boundary}--`,
            ''
        ].join('\r\n');
    } else {
        headers.push('Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64');
        body = wrap76(Buffer.from(text, 'utf8').toString('base64'));
    }

    const message = `${headers.join('\r\n')}\r\n\r\n${body}`;
    return Buffer.from(message, 'utf8').toString('base64url');
}
