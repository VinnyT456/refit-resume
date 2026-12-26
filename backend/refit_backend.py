"""Entry point for the frozen backend: PyInstaller can't start a module with relative imports."""

from app.serve import main

main()
