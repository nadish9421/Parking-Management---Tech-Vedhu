"""WSGI entry point for Flask CLI and Gunicorn."""
from parkway import create_app

app = create_app()
