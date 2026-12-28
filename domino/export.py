"""python -m domino.export runs/main/final.pt web/model  -> policy.json + policy.bin (float16)"""
import json
import os
import sys

import torch

from .evaluate import load_policy
from .obs import LAYOUT
from .model import PolicyNet


def load_export(folder):
    """Recover a frozen policy from the browser's two files."""
    with open(os.path.join(folder, "policy.json")) as f:
        meta = json.load(f)
    if meta["dtype"] != "float16" or list(map(tuple, meta["layout"])) != LAYOUT:
        raise ValueError("Incompatible browser policy")
    with open(os.path.join(folder, "policy.bin"), "rb") as f:
        data = bytearray(f.read())
    net = PolicyNet(meta["hidden"], meta["blocks"])
    state = {}
    for t in meta["tensors"]:
        shape = torch.Size(t["shape"])
        state[t["name"]] = torch.frombuffer(
            data, dtype=torch.float16, count=shape.numel(), offset=t["offset"]
        ).reshape(shape)
    net.load_state_dict(state)
    return net.requires_grad_(False).eval()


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
