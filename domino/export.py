"""python -m domino.export runs/main/final.pt web/model  -> policy.json + policy.bin (float16)"""
import json
import os
import sys

import torch

from .evaluate import load_policy
from .obs import LAYOUT


def export(ckpt, out):
    net = load_policy(ckpt)
    os.makedirs(out, exist_ok=True)
    tensors, blob, offset = [], b"", 0
    for name, p in net.state_dict().items():
        raw = p.detach().to(torch.float16).contiguous().numpy().astype("<f2").tobytes()
        tensors.append(dict(name=name, shape=list(p.shape), offset=offset))
        blob += raw
        offset += len(raw)
    meta = dict(hidden=net.hidden, blocks=net.blocks, dtype="float16", layout=LAYOUT, tensors=tensors)
    with open(os.path.join(out, "policy.json"), "w") as f:
        json.dump(meta, f)
    with open(os.path.join(out, "policy.bin"), "wb") as f:
        f.write(blob)
    print(f"{out}: {len(blob)/1e6:.2f} MB")


if __name__ == "__main__":
    export(sys.argv[1], sys.argv[2])
