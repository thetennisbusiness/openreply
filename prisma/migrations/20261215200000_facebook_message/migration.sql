-- Text sent by Messenger when someone comments a keyword on the Facebook Page
-- (or messages it). NULL keeps the campaign Instagram-only.
ALTER TABLE "Automation" ADD COLUMN "facebookMessage" TEXT;
