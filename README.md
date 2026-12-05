⚙️ Getting Started

Follow these steps to set up TripMate locally.

1. Prerequisites

Make sure you have installed:

Python 3.11 or later

Git

uv

PostgreSQL (when database integration is introduced)

2. Clone the Repository

git clone YOUR_REPOSITORY_URL

Navigate into the project directory:

cd TripMate

3. Install uv

If uv is not already installed:

pip install uv

Verify the installation:

uv --version

4. Create a Virtual Environment

Create the virtual environment:

uv venv

Activate it on Windows PowerShell:

.venv\Scripts\Activate.ps1

For macOS/Linux:

source .venv/bin/activate

5. Install Dependencies

Install all project dependencies using:

uv sync

This installs the dependencies defined in pyproject.toml and uses uv.lock to maintain consistent package versions.


