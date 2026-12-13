-- Rename the browser-workspace snapshot table so its name states what it is:
-- an opt-in cloud copy of a local activity workspace, not a separate product.
DO $$
BEGIN
 IF to_regclass('public.demo_workspaces') IS NOT NULL AND to_regclass('public.activity_workspaces') IS NULL THEN
  ALTER TABLE demo_workspaces RENAME TO activity_workspaces;
 END IF;
END; $$;
