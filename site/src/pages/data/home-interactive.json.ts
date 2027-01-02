import type { APIRoute } from 'astro';
import { buildHomeCatalog } from '../../lib/home-catalog';

export const GET: APIRoute = () => {
  const { interactivePayload } = buildHomeCatalog();
  return new Response(JSON.stringify(interactivePayload), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
};
