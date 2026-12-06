"""phase6_video_metadata_and_timeline

Revision ID: f42a91c8e301
Revises: d91f48e2a105
Create Date: 2026-12-06 08:50:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f42a91c8e301"
down_revision: str | None = "d91f48e2a105"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("media_assets", schema=None) as batch_op:
        batch_op.add_column(sa.Column("video_codec", sa.String(length=64), nullable=True))
        batch_op.add_column(sa.Column("audio_codec", sa.String(length=64), nullable=True))
        batch_op.add_column(
            sa.Column("has_audio", sa.Boolean(), server_default="0", nullable=False)
        )
        batch_op.add_column(
            sa.Column("is_vfr", sa.Boolean(), server_default="0", nullable=False)
        )
        batch_op.add_column(sa.Column("strip_key", sa.String(length=512), nullable=True))

    with op.batch_alter_table("depth_results", schema=None) as batch_op:
        batch_op.add_column(sa.Column("frame_count", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("fps", sa.Float(), nullable=True))
        batch_op.add_column(sa.Column("duration_seconds", sa.Float(), nullable=True))
        batch_op.add_column(sa.Column("stabilization_mode", sa.String(length=32), nullable=True))
        batch_op.add_column(sa.Column("preview_video_key", sa.String(length=512), nullable=True))
        batch_op.add_column(
            sa.Column("preview_raw_video_key", sa.String(length=512), nullable=True)
        )
        batch_op.add_column(sa.Column("frames_dir_key", sa.String(length=512), nullable=True))
        batch_op.add_column(sa.Column("strip_key", sa.String(length=512), nullable=True))

    with op.batch_alter_table("editor_settings", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column(
                "video_fps_mode", sa.String(length=24), server_default="original", nullable=False
            )
        )
        batch_op.add_column(
            sa.Column(
                "stabilization_mode",
                sa.String(length=24),
                server_default="stabilized",
                nullable=False,
            )
        )
        batch_op.add_column(
            sa.Column("trim_start", sa.Float(), server_default="0.0", nullable=False)
        )
        batch_op.add_column(
            sa.Column("trim_end", sa.Float(), server_default="0.0", nullable=False)
        )


def downgrade() -> None:
    with op.batch_alter_table("editor_settings", schema=None) as batch_op:
        batch_op.drop_column("trim_end")
        batch_op.drop_column("trim_start")
        batch_op.drop_column("stabilization_mode")
        batch_op.drop_column("video_fps_mode")

    with op.batch_alter_table("depth_results", schema=None) as batch_op:
        batch_op.drop_column("strip_key")
        batch_op.drop_column("frames_dir_key")
        batch_op.drop_column("preview_raw_video_key")
        batch_op.drop_column("preview_video_key")
        batch_op.drop_column("stabilization_mode")
        batch_op.drop_column("duration_seconds")
        batch_op.drop_column("fps")
        batch_op.drop_column("frame_count")

    with op.batch_alter_table("media_assets", schema=None) as batch_op:
        batch_op.drop_column("strip_key")
        batch_op.drop_column("is_vfr")
        batch_op.drop_column("has_audio")
        batch_op.drop_column("audio_codec")
        batch_op.drop_column("video_codec")
