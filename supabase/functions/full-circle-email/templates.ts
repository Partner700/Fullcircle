export type Language = 'en' | 'fr';
export type EmailKind = 'award' | 'bonus' | 'event' | 'update' | 'inactive';

const APP = 'https://fullcircle.partnertai.com/';
const DOVE = APP + 'icons/fullcircle-dove-clean.png';
const escape = (value: string) => value.replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]!));
const copy = {
  en: {
    award: { subject: 'Congratulations on your Full Circle award!', title: 'You have earned an award', body: 'Your dedication is bearing fruit. A new award is waiting for you in Full Circle. Keep showing up, studying and growing.' },
    bonus: { subject: 'A new bonus awaits you in Full Circle', title: 'Your bonus is here', body: 'A reward has been added to your Full Circle account. Open the app to discover your bonus and continue your journey.' },
    event: { subject: 'Coming up in Full Circle', title: 'See what is coming up', body: 'Join the Full Circle community at our upcoming event. Open the app to confirm the details and availability.' },
    update: { subject: 'What is new in Full Circle', title: 'Your Full Circle experience is growing', body: 'Discover the latest improvements and features in your Full Circle app.' },
    inactive: { subject: 'Welcome back to Full Circle', title: 'There is a place for you', body: 'Ready to begin again? Take a moment to return to the Word, reconnect with your community and continue at your own pace.' },
    cta: 'Open Full Circle', prefs: 'Manage email preferences in the app.', unsubscribe: 'Unsubscribe', footer: 'Full Circle · The Night Session Organisation'
  },
  fr: {
    award: { subject: 'Félicitations pour votre distinction Full Circle !', title: 'Vous avez obtenu une distinction', body: 'Votre engagement porte du fruit. Une nouvelle distinction vous attend dans Full Circle. Continuez à apprendre et à grandir.' },
    bonus: { subject: 'Un nouveau bonus vous attend dans Full Circle', title: 'Votre bonus est arrivé', body: 'Une récompense a été ajoutée à votre compte Full Circle. Ouvrez l’application pour découvrir votre bonus et poursuivre votre parcours.' },
    event: { subject: 'À venir dans Full Circle', title: 'Découvrez le prochain événement', body: 'Rejoignez la communauté Full Circle lors de notre prochain événement. Consultez les détails et les places disponibles dans l’application.' },
    update: { subject: 'Les nouveautés de Full Circle', title: 'Votre expérience Full Circle évolue', body: 'Découvrez les dernières améliorations et fonctionnalités de votre application Full Circle.' },
    inactive: { subject: 'Heureux de vous retrouver dans Full Circle', title: 'Vous avez votre place parmi nous', body: 'Prêt à reprendre votre parcours ? Revenez à la Parole, retrouvez votre communauté et continuez à votre rythme.' },
    cta: 'Ouvrir Full Circle', prefs: 'Gérez vos préférences e-mail dans l’application.', unsubscribe: 'Se désabonner', footer: 'Full Circle · The Night Session Organisation'
  }
} as const;

export function renderEmail(kind: EmailKind, language: Language, detail = '') {
  const words = copy[language];
  const item = words[kind];
  const isCampaign = ['event','update','inactive'].includes(kind);
  const safeDetail = escape(detail.trim().slice(0, 1000));
  const detailHtml = safeDetail ? '<p style="padding:16px;background:#26395D;color:#DDE3FF;border-radius:12px;line-height:1.6">' + safeDetail + '</p>' : '';
  const unsub = isCampaign ? '<p><a style="color:#BFC9FF" href="{{ unsubscribe }}">' + words.unsubscribe + '</a></p>' : '';
  const html = '<!doctype html><html lang="' + language + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0;background:#EDF6FF;font-family:Arial,sans-serif;color:#DDE3FF"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:24px 12px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#17243C;border-radius:20px;overflow:hidden"><tr><td align="center" style="padding:28px 24px;background:#1E2F4A"><img src="' + DOVE + '" width="72" height="72" alt="Full Circle" style="object-fit:contain"><div style="font-size:24px;font-weight:bold;color:#DDE3FF;margin-top:10px">Full Circle</div></td></tr><tr><td style="padding:28px"><h1 style="font-size:26px;line-height:1.25;color:#E8B958;margin:0 0 18px">' + item.title + '</h1><p style="font-size:16px;line-height:1.65;color:#DDE3FF">' + item.body + '</p>' + detailHtml + '<p style="margin:28px 0 16px"><a href="' + APP + '" style="display:inline-block;background:#3D52E8;color:#ffffff;padding:14px 22px;text-decoration:none;font-weight:bold;border-radius:12px">' + words.cta + '</a></p></td></tr><tr><td align="center" style="background:#1E2F4A;padding:20px;color:#BFC9FF;font-size:12px;line-height:1.5">' + words.footer + '<p>' + words.prefs + '</p>' + unsub + '</td></tr></table></td></tr></table></body></html>';
  return { subject: item.subject, htmlContent: html, textContent: [item.title,item.body,detail,APP,words.prefs].filter(Boolean).join('\n\n'), isCampaign };
}
