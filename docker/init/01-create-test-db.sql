-- Bootstrap only: creates the database the integration tests run against, so they
-- never touch the development database. This is NOT a schema migration -- every table,
-- column and index in this project comes from `prisma migrate dev` (see prisma/migrations).
CREATE DATABASE document_vault_test OWNER vault;
