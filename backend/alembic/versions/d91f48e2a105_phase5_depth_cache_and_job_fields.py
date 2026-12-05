"""phase5_depth_cache_and_job_fields

Revision ID: d91f48e2a105
Revises: c396900047ca
Create Date: 2026-12-05 18:10:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d91f48e2a105"
down_revision: str | None = "c396900047ca"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("depth_results", schema=None) as batch_op:
        batch_op.add_column(sa.Column("preview_8bit_key", sa.String(length=512), nullable=True))
        batch_op.add_column(sa.Column("color_preview_key", sa.String(length=512), nullable=True))
        batch_op.add_column(sa.Column("cache_signature", sa.String(length=64), nullable=True))
        batch_op.add_column(sa.Column("device_type", sa.String(length=16), nullable=True))
        batch_op.add_column(sa.Column("width", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("height", sa.Integer(), nullable=True))
        batch_op.create_index(
            batch_op.f("ix_depth_results_cache_signature"),
            ["cache_signature"],
            unique=False,
        )

    with op.batch_alter_table("processing_jobs", schema=None) as batch_op:
        batch_op.add_column(sa.Column("result_depth_id", sa.String(length=36), nullable=True))
        batch_op.add_column(sa.Column("suggestion_json", sa.Text(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("processing_jobs", schema=None) as batch_op:
        batch_op.drop_column("suggestion_json")
        batch_op.drop_column("result_depth_id")

    with op.batch_alter_table("depth_results", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_depth_results_cache_signature"))
        batch_op.drop_column("height")
        batch_op.drop_column("width")
        batch_op.drop_column("device_type")
        batch_op.drop_column("cache_signature")
        batch_op.drop_column("color_preview_key")
        batch_op.drop_column("preview_8bit_key")
