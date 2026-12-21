import type { NextConfig } from "next";

// Never build a usable preview with the inherited production Supabase project.
if (process.env.VERCEL_ENV === 'preview' && (
  !process.env.INTERTEX_STAGING_URL ||
  process.env.INTERTEX_STAGING_URL !== process.env.NEXT_PUBLIC_SUPABASE_URL ||
  !process.env.INTERTEX_STAGING_SERVICE_KEY ||
  process.env.INTERTEX_STAGING_SERVICE_KEY !== process.env.SUPABASE_SERVICE_ROLE_KEY
)) throw new Error('Configure an isolated Intertex preview project first.')

const nextConfig: NextConfig = {
  /* config options here */
};

export default nextConfig;
