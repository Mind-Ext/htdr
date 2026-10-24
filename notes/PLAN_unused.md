### How You Would Adapt This Architecture for Multi-User

To turn this blueprint into a scalable multi-user service, you would split the architecture into three tiers:

```
[ Web Browser ]
      │
      ├─► 1. Load Reader App UI (app.myservice.com)
      │
      ├─► 2. Load Untrusted Paper (sandboxed-viewer.myservice.com/doc/:docId)
      │      └── Fetched from CDN / Object Storage (S3/R2 CAS blobs)
      │
      └─► 3. Hydrate Annotations (api.myservice.com/api/v1/annotations?docId=...)
             └── Fetched from PostgreSQL / Redis
```

1. **Storage Tier:**
   * **Paper HTML & CAS Assets:** Moved from local folders to S3 / Cloudflare R2 (`s3://my-bucket/cas/<hash>.<ext>` and `s3://my-bucket/docs/<docId>/index.html`).
   * **Annotations & Users:** Moved from `htdr-data.js` to a relational database (PostgreSQL / Supabase):
     ```sql
     CREATE TABLE annotations (
         id UUID PRIMARY KEY,
         user_id UUID REFERENCES users(id),
         doc_id TEXT NOT NULL,
         target_selector JSONB NOT NULL,
         body JSONB NOT NULL,
         updated_at TIMESTAMPTZ NOT NULL
     );
     ```
2. **Rendering / Sandboxing Tier:**
   * Instead of injecting scripts directly into the paper's main window, the reader application embeds the paper via an isolated `<iframe>` hosted on a separate untrusted subdomain with strict Content Security Policy (CSP).
   * Annotations communicate between the reader UI and the document frame using `window.postMessage`.
3. **Sync Tier:**
   * Replace `BroadcastChannel` with WebSockets or Server-Sent Events (SSE) backed by a Redis pub/sub queue for collaborative or multi-device live sync.

### Summary
The architecture in [PLAN_backend.md](file:///home/being/workspace/htdr/PLAN_backend.md) is great *because* it commits fully to local-first principles (zero database, POSIX hardlinks, direct file viewing via `file:///`). To make it multi-user, you would keep its **CAS storage and immutable DOM philosophy**, but swap the **storage engine to Object Storage (S3)**, the **state layer to an ACID database (Postgres)**, and enforce **domain-isolated sandboxing** for untrusted HTML execution.