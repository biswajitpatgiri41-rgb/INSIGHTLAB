# Reusable analytics package (planned)

The initial profiling functions live in `services/api/app/analytics.py` to keep the first end-to-end slice simple. As the algorithm surface grows, extract this module into a separately versioned `insightlab-analytics` Python package consumed by the API and background workers.