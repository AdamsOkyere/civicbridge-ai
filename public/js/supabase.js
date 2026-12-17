// Browser code must not use Supabase service-role credentials.
// Public APIs in this application use Vercel serverless functions.
window.CivicBridgeBrowserConfig = Object.freeze({
  directTableAccess: false,
  publicApiOnly: true,
});
