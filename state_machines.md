# State Machines - Reminders

> Entity lifecycles. What states exist, how transitions happen, and what guards them.

## Reminder occurrence

**States:** active, completed, soft-deleted  
**Initial:** active  
**Transitions:**
- active -> completed on `PATCH /api/reminders/{id}` with `completed=true`, guarded by calendar access and a matching version
- completed -> active on `PATCH /api/reminders/{id}` with `completed=false`, guarded by calendar access and a matching version
- active or completed -> soft-deleted on `DELETE /api/reminders/{id}`, guarded by calendar access and a matching version
- active or completed -> active or completed on edit, guarded by calendar access; `scope=future` includes the selected and later series occurrences
- soft-deleted -> purged on retention scheduler execution after the configured retention period

**Source:** `backend/app/api.py:500`, `backend/app/api.py:615`, `backend/app/models.py:136`.

## Recurrence series

**States:** created, partially modified, partially deleted, fully deleted  
**Initial:** created  
**Transitions:**
- created -> partially modified on a `single` update or delete
- created or partially modified -> partially modified on a `future` update
- created or partially modified -> partially deleted on a `future` delete that leaves earlier occurrences
- any active state -> fully deleted when no active occurrences remain

**Source:** `backend/app/api.py:414`, `backend/app/api.py:500`, `backend/app/api.py:615`.
