import { env } from '@/config/env';
import { logger } from '@/config/logger';

/** The SMS boundary: one `send`, so a real gateway is one new branch here (Q11 is still open). */
export interface SmsProvider {
  readonly name: string;
  /** False = no gateway: an SMS fails with NO_PROVIDER instead of being tried. */
  readonly configured: boolean;
  send(to: string, text: string, senderId: string): Promise<void>;
}

const logProvider: SmsProvider = {
  name: 'log',
  configured: true,
  async send(to, text, senderId) {
    logger.info({ to, senderId, chars: [...text].length }, 'sms (log provider)');
  },
};

const noProvider: SmsProvider = {
  name: 'none',
  configured: false,
  async send() {
    throw new Error('No SMS provider is configured');
  },
};

export const smsProvider: SmsProvider = env.SMS_PROVIDER === 'log' ? logProvider : noProvider;
