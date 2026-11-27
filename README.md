# MiGaffer

Private Fantasy Premier League assistant. Advises only: it never logs in to FPL or makes transfers.

- `RULES.md`: the FPL rules MiGaffer uses, checked against FPL's own data.
- `pipeline/`: Python data jobs (run on GitHub Actions).
- `web/`: React app (Netlify). Added in Phase 2.

Run the tests:

    cd pipeline
    pip install -r requirements.txt
    pytest
