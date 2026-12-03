# RTX 4050 (6 GB VRAM) Depth Estimation & Caching Pipeline Notes

## 1. Hardware Profile
- **GPU:** NVIDIA GeForce RTX 4050 Laptop GPU (Ada Lovelace `SM89`, 6141 MiB dedicated VRAM)
- **Precision:** Native `torch.bfloat16` autocast (`torch.cuda.is_bf16_supported() == True`) prevents fp16 overflow in DINOv2 attention blocks while cutting activation memory by ~50%.
- **Attention Backend:** Native PyTorch CUDA `F.scaled_dot_product_attention` (`fused_attn=True` in `depth_anything_3/model/dinov2/layers/attention.py`).

## 2. Approved Checkpoints (Downloaded On-Demand in Phase 2)
No model weights are committed to Git or downloaded during Phase 0. On first inference in Phase 2, `HF_HOME=storage/models` caches:
- `depth-anything/DA3-SMALL` (`da3-small.yaml`)
- `depth-anything/DA3-BASE` (`da3-base.yaml`)
- `depth-anything/DA3MONO-LARGE` (`da3mono-large.yaml`)

## 3. Temporal Video Alignment Without Exceeding 6 GB VRAM
- `DA3-SMALL` and `DA3-BASE` include cross-view alternating attention (`alt_start: 4`). Processing `N=6..8` frames per window with `K=2` overlapping frames allows computing an affine scale-and-shift `(s, t)` on the overlap region via robust least squares so consecutive chunks stitch seamlessly without depth pumping.
- `DA3MONO-LARGE` (`alt_start: -1`) is purely monocular; frames are inferred in micro-batches (`N=1..2`) and temporally stabilized using optical-flow / overlap scale-shift + optional EMA smoothing.
