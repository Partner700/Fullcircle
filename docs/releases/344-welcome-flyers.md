# Release 344 — Reusable welcome flyers

- All welcome flyers share a renderer that automatically blurs a copy of their own artwork behind an uncropped, sharp foreground flyer with full-size viewing.
- Instructor Announcements includes Welcome Flyers: upload, preview, title, schedule, audience, pause, edit and removal.
- Existing general announcement storage and instructor-managed shared-image upload permissions are reused; no database schema change is required. Tagged flyer records are queried separately and excluded from general text slides.
- Verified build source: ef6674e8174ab2950f70afd93b82cb23aab289d3; immutable snapshot: 275b7ea41dc03b2870aa449975d636788991a030.
