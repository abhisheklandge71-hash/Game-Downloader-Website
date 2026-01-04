Flask backend for the project

Run (Windows):

```powershell
python -m venv venv
venv\Scripts\activate
pip install -r backend\requirements.txt
python backend\app.py
```

Run (cross-platform):

```bash
python -m venv venv
source venv/bin/activate  # macOS / Linux
pip install -r backend/requirements.txt
python backend/app.py
```

API endpoints:

- GET /api/hello  -> simple greeting
- POST /api/echo  -> echoes JSON payload

The server serves the static files in the project root (including `index.html`).
