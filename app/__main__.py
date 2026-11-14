"""Point d'entrée : `python -m app`."""
import uvicorn

from . import config


def main() -> None:
    uvicorn.run(
        "app.main:app",
        host=config.HOST,
        port=config.PORT,
        proxy_headers=True,
        forwarded_allow_ips=config.FORWARDED_ALLOW_IPS,
        log_level="info",
    )


if __name__ == "__main__":
    main()
