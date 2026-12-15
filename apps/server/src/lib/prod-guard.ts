/**
 * Guard utility for seed and rehearsal scripts to prevent accidental execution against production databases.
 */
export function ensureNotProduction(
  scriptName: string,
  connectionString?: string,
  options: { allowProd?: boolean } = {}
): void {
  const nodeEnv = process.env.NODE_ENV;
  const connStr = connectionString || process.env.DATABASE_URL || '';
  
  const isProdEnv = nodeEnv === 'production';
  const isProdUrl = connStr.includes('prod') || connStr.includes('production') || connStr.includes('supabase.co');

  if ((isProdEnv || isProdUrl) && !options.allowProd) {
    throw new Error(
      `PLT-011 AC3: Refusing to run ${scriptName} against production environment/database without --allow-prod flag.`
    );
  }
}
