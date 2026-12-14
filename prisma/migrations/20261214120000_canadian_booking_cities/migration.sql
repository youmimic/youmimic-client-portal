-- Safe additive migration: the Canadian site's filming cities. The enum keeps
-- its original name; each site only offers its own cities (see
-- lib/validations/booking.ts). Existing rows are untouched.

ALTER TYPE "AustralianCapitalCity" ADD VALUE IF NOT EXISTS 'vancouver';
ALTER TYPE "AustralianCapitalCity" ADD VALUE IF NOT EXISTS 'toronto';
