/**
 * Marca do remetente, só pelo domínio do endereço e só na lista abaixo. O nome
 * exibido não conta: qualquer um pode se chamar "GitHub". Nada é buscado na
 * internet, porque pedir o ícone contaria a outro site quem escreve para você.
 */
const DOMAINS = {
  github: ['github.com'], google: ['google.com', 'google.com.br', 'youtube.com'], linkedin: ['linkedin.com'], quora: ['quora.com'], render: ['render.com'],
  steam: ['steampowered.com', 'steamcommunity.com'], spotify: ['spotify.com'], nubank: ['nubank.com.br'], uber: ['uber.com'], activision: ['activision.com'],
  mercadopago: ['mercadopago.com', 'mercadopago.com.br'], roblox: ['roblox.com'], microsoftonedrive: ['onedrive.com'], microsoft: ['microsoft.com', 'live.com', 'outlook.com'],
  tiktok: ['tiktok.com'], epicgames: ['epicgames.com'], postman: ['getpostman.com', 'postman.com'], atlassian: ['atlassian.net', 'atlassian.com'], coursera: ['coursera.org'],
  facebook: ['facebookmail.com', 'facebook.com'], codacy: ['codacy.com'], supabase: ['supabase.com', 'supabase.io'], ngrok: ['ngrok.com'], xbox: ['xbox.com'], openai: ['openai.com'],
  crunchyroll: ['crunchyroll.com'], vercel: ['vercel.com'], amazon: ['amazon.com', 'amazon.com.br'], amazonaws: ['amazonaws.com'], netflix: ['netflix.com'], paypal: ['paypal.com', 'paypal.com.br'],
  apple: ['apple.com'], discord: ['discord.com', 'discordapp.com'], slack: ['slack.com'], notion: ['notion.so', 'makenotion.com'], figma: ['figma.com'], docker: ['docker.com'], npm: ['npmjs.com'],
  sentry: ['sentry.io'], cloudflare: ['cloudflare.com'], gitlab: ['gitlab.com'], trello: ['trello.com'], instagram: ['instagram.com'], whatsapp: ['whatsapp.com'], twitch: ['twitch.tv'],
  adobe: ['adobe.com'], dropbox: ['dropbox.com', 'dropboxmail.com'], zoom: ['zoom.us'], airbnb: ['airbnb.com'], ifood: ['ifood.com.br'], picpay: ['picpay.com'], nvidia: ['nvidia.com'],
  playstation: ['playstation.com'], aliexpress: ['aliexpress.com'], x: ['x.com', 'twitter.com'], reddit: ['reddit.com', 'redditmail.com'], medium: ['medium.com'], udemy: ['udemy.com', 'udemymail.com'],
  duolingo: ['duolingo.com'], heroku: ['heroku.com'], netlify: ['netlify.com'], railway: ['railway.app', 'railway.com'], cloudinary: ['cloudinary.com'], expo: ['expo.dev'], stripe: ['stripe.com'],
  samsung: ['samsung.com'], mozilla: ['mozilla.org', 'mozilla.com'], canva: ['canva.com'],
};
const BY_DOMAIN = new Map(Object.entries(DOMAINS).flatMap(([brand, list]) => list.map((d) => [d, brand])));

/** @param {{ from?: string, authFailed?: boolean }} message @returns {string|null} */
export function brandOf({ from, authFailed }) {
  if (authFailed) return null; // remetente que pode ser falso não ganha o ícone da marca
  const parts = String(from ?? '').split('@').pop().toLowerCase().split('.');
  for (let i = 0; i < parts.length - 1; i++) {
    const brand = BY_DOMAIN.get(parts.slice(i).join('.'));
    if (brand) return brand;
  }
  return null;
}

export const knownBrands = () => Object.keys(DOMAINS);
