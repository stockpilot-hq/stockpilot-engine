"""The Job platform (ADR 0018). A Job module declares SOURCES, transform and OUTPUT; the platform does the rest."""
from .job import Job
from .runner import run

__all__ = ["Job", "run"]
