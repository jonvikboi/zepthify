"""phase7_exports_preferences_and_persistence

Revision ID: a73c82b19d04
Revises: f42a91c8e301
Create Date: 2026-12-06 20:15:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "a73c82b19d04"
down_revision: str | None = "f42a91c8e301"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "user_preferences",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column(
            "default_image_model_id",
            sa.String(length=128),
            server_default="depth-anything/DA3-BASE",
            nullable=False,
        ),
        sa.Column(
            "default_video_model_id",
            sa.String(length=128),
            server_default="depth-anything/DA3-SMALL",
            nullable=False,
        ),
        sa.Column("default_process_res", sa.Integer(), server_default="504", nullable=False),
        sa.Column("preferred_device", sa.String(length=16), server_default="cuda", nullable=False),
        sa.Column(
            "default_colormap", sa.String(length=32), server_default="grayscale", nullable=False
        ),
        sa.Column(
            "default_image_export_format",
            sa.String(length=32),
            server_default="png_16bit",
            nullable=False,
        ),
        sa.Column(
            "default_video_export_format",
            sa.String(length=32),
            server_default="mp4_h264",
            nullable=False,
        ),
        sa.Column("default_jpeg_quality", sa.Integer(), server_default="92", nullable=False),
        sa.Column(
            "default_video_quality",
            sa.String(length=24),
            server_default="balanced",
            nullable=False,
        ),
        sa.Column(
            "default_include_metadata", sa.Boolean(), server_default="0", nullable=False
        ),
        sa.Column(
            "default_preserve_audio", sa.Boolean(), server_default="1", nullable=False
        ),
        sa.Column("saved_presets_json", sa.Text(), server_default="[]", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_user_preferences_user_id"), "user_preferences", ["user_id"], unique=True
    )

    with op.batch_alter_table("editor_settings", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column("active_depth_result_id", sa.String(length=36), nullable=True)
        )

    with op.batch_alter_table("processing_jobs", schema=None) as batch_op:
        batch_op.add_column(sa.Column("result_export_id", sa.String(length=36), nullable=True))

    with op.batch_alter_table("export_records", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column(
                "mime_type",
                sa.String(length=128),
                server_default="application/octet-stream",
                nullable=False,
            )
        )
        batch_op.add_column(sa.Column("width", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("height", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("duration_seconds", sa.Float(), nullable=True))
        batch_op.add_column(sa.Column("frame_count", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("thumbnail_key", sa.String(length=512), nullable=True))
        batch_op.add_column(sa.Column("metadata_key", sa.String(length=512), nullable=True))
        batch_op.add_column(sa.Column("metadata_json", sa.Text(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("export_records", schema=None) as batch_op:
        batch_op.drop_column("metadata_json")
        batch_op.drop_column("metadata_key")
        batch_op.drop_column("thumbnail_key")
        batch_op.drop_column("frame_count")
        batch_op.drop_column("duration_seconds")
        batch_op.drop_column("height")
        batch_op.drop_column("width")
        batch_op.drop_column("mime_type")

    with op.batch_alter_table("processing_jobs", schema=None) as batch_op:
        batch_op.drop_column("result_export_id")

    with op.batch_alter_table("editor_settings", schema=None) as batch_op:
        batch_op.drop_column("active_depth_result_id")

    op.drop_index(op.f("ix_user_preferences_user_id"), table_name="user_preferences")
    op.drop_table("user_preferences")
