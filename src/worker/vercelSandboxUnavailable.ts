// Remplaçant de @vercel/sandbox sur Cloudflare Workers (alias dans wrangler.jsonc).
// La sandbox Vercel n'existe que sur Vercel : ici le rendu tourne dans GitHub Actions
// (render-worker.yml). Ce repli n'est atteint que si le dispatch GitHub échoue.

const MESSAGE = "sandbox Vercel indisponible sur Cloudflare : le rendu passe par GitHub Actions";

export class Sandbox {
  static async getOrCreate(): Promise<never> {
    throw new Error(MESSAGE);
  }
  static async get(): Promise<never> {
    throw new Error(MESSAGE);
  }
}
