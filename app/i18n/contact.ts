// Contact page wording. English drafted 7 Dec 2026 for the owner's approval; then all 25 languages.
export const CONTACT_TO_DEFAULT='support@medicea.global';
export const contactCopyEn={
 title:'Contact us',
 intro:'A question, a problem with a search, or a medicine detail that looks wrong? Write to us and we will reply by email.',
 name:'Your name (optional)',
 email:'Your email address',
 topic:'What is it about?',
 topics:{general:'General question',search:'A problem with a search or a result',info:'Medicine information that looks wrong',account:'My account or signing in',payment:'Payments and search bundles',business:'Business or partnership',privacy:'My personal data',other:'Something else'} as Record<string,string>,
 medicine:'Medicine and countries (optional)',
 medicineHint:'For example: Co-Efferalgan, Italy to United Kingdom.',
 message:'Your message',
 health:'Please do not include health details we do not need. In an emergency, call your local emergency number.',
 privacy:'We use your details only to reply to you.',
 send:'Send message',
 sending:'Sending…',
 sent:'Thank you. Your message has been sent. We will reply to {email}.',
 error:'Sorry, your message could not be sent. Please email {to}.',
 tooMany:'You have sent several messages in a short time. Please try again later.',
 back:'Back to home',
};
