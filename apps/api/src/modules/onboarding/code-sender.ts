import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';

/**
 * How the 6-digit code reaches the new joiner.
 *
 *  - manual (default): HR sees the code once, with the link, and sends both
 *    on WhatsApp. Works with no provider at all.
 *  - msg91: SMS through MSG91's OTP API. Needs MSG91_AUTH_KEY and a
 *    DLT-approved MSG91_OTP_TEMPLATE_ID whose text has the ##OTP## variable.
 *  - whatsapp: WhatsApp Cloud API authentication template. Needs
 *    WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_OTP_TEMPLATE
 *    (an approved "authentication" template; language WHATSAPP_OTP_LANG, default en).
 *
 * Choose with JOIN_CODE_DELIVERY. Neither provider has been exercised against
 * the live service from this codebase yet: test once with a real number.
 */
export type Delivery = 'manual' | 'msg91' | 'whatsapp';

@Injectable()
export class CodeSender {
  private readonly log = new Logger(CodeSender.name);

  get mode(): Delivery {
    const m = (process.env.JOIN_CODE_DELIVERY ?? 'manual').toLowerCase();
    return m === 'msg91' || m === 'whatsapp' ? m : 'manual';
  }

  /** Sends a code. Throws if the provider refuses; never logs the code. */
  async send(mobile10: string, code: string): Promise<void> {
    if (this.mode === 'msg91') return this.msg91(mobile10, code);
    if (this.mode === 'whatsapp') return this.whatsapp(mobile10, code);
  }

  private async msg91(mobile10: string, code: string) {
    const key = process.env.MSG91_AUTH_KEY;
    const template = process.env.MSG91_OTP_TEMPLATE_ID;
    if (!key || !template) throw new ServiceUnavailableException('SMS is not set up on the server.');
    const url = new URL('https://control.msg91.com/api/v5/otp');
    url.searchParams.set('template_id', template);
    url.searchParams.set('mobile', `91${mobile10}`);
    url.searchParams.set('otp', code);
    const res = await fetch(url, { method: 'POST', headers: { authkey: key, 'Content-Type': 'application/json' }, body: '{}' });
    const body = (await res.json().catch(() => ({}))) as { type?: string; message?: string };
    if (!res.ok || body.type === 'error') {
      this.log.error(`MSG91 refused: ${res.status} ${body.message ?? ''}`);
      throw new ServiceUnavailableException('The code could not be sent. Ask HR for it.');
    }
  }

  private async whatsapp(mobile10: string, code: string) {
    const token = process.env.WHATSAPP_TOKEN;
    const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
    const template = process.env.WHATSAPP_OTP_TEMPLATE;
    if (!token || !phoneId || !template) throw new ServiceUnavailableException('WhatsApp is not set up on the server.');
    const res = await fetch(`https://graph.facebook.com/v20.0/${phoneId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: `91${mobile10}`,
        type: 'template',
        template: {
          name: template,
          language: { code: process.env.WHATSAPP_OTP_LANG ?? 'en' },
          components: [
            { type: 'body', parameters: [{ type: 'text', text: code }] },
            { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
          ],
        },
      }),
    });
    if (!res.ok) {
      this.log.error(`WhatsApp refused: ${res.status} ${await res.text().catch(() => '')}`);
      throw new ServiceUnavailableException('The code could not be sent. Ask HR for it.');
    }
  }
}
