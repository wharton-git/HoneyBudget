import type { RequestHandler } from '@builder.io/qwik-city';

export const onPost: RequestHandler = async ({ json }) => {
  json(403, { error: 'Inscription locale désactivée. Veuillez créer votre compte sur Xeon.' });
};
