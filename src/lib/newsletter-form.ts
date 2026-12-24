/**
 * newsletter-form.ts — what the /newsletter/ form does, without the DOM, so it
 * can be tested: the payload it posts and how it reads the Worker's answers.
 * The page renders "coming soon" on the server; the form opens only after
 * GET /newsletter/status says `configured: true` (worker/handlers/newsletter.ts).
 */
import { MAX_NEWSLETTER_STORIES, NEWSLETTER_TOPICS, type NewsletterLocale, type NewsletterTopic } from './newsletter';

export type FormState = 'soon' | 'open' | 'sending' | 'sent' | 'error';

export interface SignupInput {
  email: string;
  locale: NewsletterLocale;
  topics: readonly string[];
  /** Single stories of the ones the reader follows, by slug. */
  stories?: readonly string[];
  consent: boolean;
  website: string;
}

export interface SignupPayload {
  email: string;
  locale: NewsletterLocale;
  topics: NewsletterTopic[];
  stories?: string[];
  consent: true;
  website: string;
}

export type SignupProblem = 'email' | 'topics' | 'stories' | 'consent';

export function signupPayload(input: SignupInput): { payload?: SignupPayload; problem?: SignupProblem } {
  const email = input.email.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return { problem: 'email' };
  const topics = NEWSLETTER_TOPICS.filter((t) => input.topics.includes(t));
  const stories = [...(input.stories ?? [])];
  if (topics.length === 0 && stories.length === 0) return { problem: 'topics' };
  if (stories.length > MAX_NEWSLETTER_STORIES) return { problem: 'stories' };
  if (!input.consent) return { problem: 'consent' };
  return { payload: { email, locale: input.locale, topics, ...(stories.length ? { stories } : {}), consent: true, website: input.website } };
}

/** Only an explicit `configured: true` opens the form; anything else stays "coming soon". */
export function isOpen(status: unknown): boolean {
  return !!status && typeof status === 'object' && (status as { configured?: unknown }).configured === true;
}

export type SubmitOutcome = 'sent' | 'soon' | 'invalid' | 'limit' | 'error';

export function submitOutcome(httpStatus: number, body: unknown): SubmitOutcome {
  const error = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined;
  if (httpStatus === 202) return 'sent';
  if (httpStatus === 503 && error === 'not_configured') return 'soon';
  if (httpStatus === 503 && error === 'daily_limit') return 'limit';
  if (httpStatus === 400) return 'invalid';
  return 'error';
}

export const FORM_TEXT: Record<NewsletterLocale, Record<SubmitOutcome | 'soonBanner' | SignupProblem | 'sending', string>> = {
  en: {
    soonBanner: 'Coming soon: sign-ups open once the email provider is set up. Until then, follow Watchboard by RSS, Telegram or Bluesky.',
    sending: 'Sending…',
    sent: 'Check your inbox: we sent you a confirmation link. Nothing is sent until you press it, and the request is deleted after 48 hours.',
    soon: 'Sign-ups are not open yet. Please come back soon.',
    invalid: 'Please check the address and choose at least one topic.',
    limit: 'Too many sign-ups today. Please try again tomorrow.',
    error: 'Something went wrong. Please try again later.',
    email: 'Please enter a valid email address.',
    topics: 'Choose at least one topic.',
    stories: `Choose at most ${MAX_NEWSLETTER_STORIES} of the topics you follow: each is its own email.`,
    consent: 'Please confirm you have read the privacy notice.',
  },
  es: {
    soonBanner: 'Próximamente: las suscripciones abren cuando quede configurado el proveedor de correo. Mientras tanto, sigue Watchboard por RSS, Telegram o Bluesky.',
    sending: 'Enviando…',
    sent: 'Revisa tu correo: te enviamos un enlace de confirmación. No te enviaremos nada hasta que lo pulses, y la solicitud se borra a las 48 horas.',
    soon: 'Las suscripciones aún no están abiertas. Vuelve pronto.',
    invalid: 'Revisa la dirección y elige al menos un tema.',
    limit: 'Hubo demasiadas suscripciones hoy. Intenta de nuevo mañana.',
    error: 'Algo salió mal. Intenta más tarde.',
    email: 'Escribe una dirección de correo válida.',
    topics: 'Elige al menos un tema.',
    stories: `Elige como mucho ${MAX_NEWSLETTER_STORIES} de los temas que sigues: cada uno es un correo aparte.`,
    consent: 'Confirma que leíste el aviso de privacidad.',
  },
};
