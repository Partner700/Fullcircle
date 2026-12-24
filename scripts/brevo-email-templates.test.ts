import { strict as assert } from 'node:assert';
import { renderEmail, type EmailKind } from '../supabase/functions/full-circle-email/templates.ts';
for (const kind of ['award','bonus','event','update','inactive'] as EmailKind[]) {
 const a=renderEmail(kind,'en','<script>unexpected</script>');
 const b=renderEmail(kind,'fr');
 assert.notEqual(a.subject,b.subject);
 assert(a.htmlContent.includes('icons/fullcircle-dove-clean.png'));
 assert(a.htmlContent.includes('#17243C'));
 assert(!a.htmlContent.includes('<script>'));
 assert(a.htmlContent.includes('&lt;script&gt;'));
 assert.equal(a.htmlContent.includes('{{ unsubscribe }}'),a.isCampaign);
 assert.equal(a.isCampaign,['event','update','inactive'].includes(kind));
 assert(b.htmlContent.includes('lang="fr"'));
}
console.log('All ten branded bilingual email variants passed.');
