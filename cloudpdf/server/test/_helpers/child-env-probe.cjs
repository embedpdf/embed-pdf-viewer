// Reports what a forked child received for the environment keys a test plants.
const read = (name) => process.env[name] ?? null;
process.send({
  NODE_OPTIONS: read('NODE_OPTIONS'),
  CLOUDPDF_JWT_SECRET: read('CLOUDPDF_JWT_SECRET'),
});
