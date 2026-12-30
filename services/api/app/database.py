# Подключение к БД: параметры из окружения.
import os
import pymysql


def get_connection(database=None, read_only=False):
    host = os.getenv("DB_READ_HOST", "mysql-replica") if read_only else os.getenv("DB_HOST", "mysql")
    try:
        return pymysql.connect(
            host=host,
            port=int(os.getenv("DB_READ_PORT", os.getenv("DB_PORT", "3306")) if read_only else os.getenv("DB_PORT", "3306")),
            user=os.getenv("DB_USER", "boardy"),
            password=os.getenv("DB_PASSWORD", "boardy"),
            database=database or os.getenv("DB_NAME", "boardy_api"),
            cursorclass=pymysql.cursors.DictCursor,
        )
    except pymysql.err.OperationalError:
        if not read_only:
            raise
        return pymysql.connect(
            host=os.getenv("DB_HOST", "mysql"),
            port=int(os.getenv("DB_PORT", "3306")),
            user=os.getenv("DB_USER", "boardy"),
            password=os.getenv("DB_PASSWORD", "boardy"),
            database=database or os.getenv("DB_NAME", "boardy_api"),
            cursorclass=pymysql.cursors.DictCursor,
        )
