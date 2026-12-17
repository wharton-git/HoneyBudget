import type { RequestHandler } from '@builder.io/qwik-city';

export const onPost: RequestHandler = async ({ json }) => {
  json(403, { error: 'Connexion locale désactivée. Veuillez vous connecter avec Xeon.' });
};
