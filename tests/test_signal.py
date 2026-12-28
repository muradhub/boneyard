import torch

from domino.export import load_export
from domino.obs import OBS_DIM, OFFSETS
from domino.ppo import Config, Trainer, phase_weights


def test_opening_reweights_only_choices():
    x = torch.zeros(4, OBS_DIM)
    x[:, OFFSETS["counts"]:OFFSETS["counts"] + 2] = 1
    for i, count in enumerate([0, 2, 4, 6]):
        x[i, OFFSETS["played_by"]:OFFSETS["played_by"] + count] = 1
    w = phase_weights(x, torch.tensor([True, True, True, False]), 0.25)
    torch.testing.assert_close(w, torch.tensor([0.4, 1., 1.6, 0.]))


def test_teacher_is_frozen_and_masked(tmp_path):
    cfg = Config(num_envs=16, horizon=8, hidden=32, blocks=1, teacher_coef=0.35,
                 opening_weight=0.25, out=str(tmp_path), device="cpu")
    trainer = Trainer(cfg)
    buf = trainer.collect()
    assert not buf["teacher"][~buf["legal"]].any()
    torch.testing.assert_close(buf["teacher"].sum(-1), torch.ones_like(buf["logp"]))
    assert torch.isfinite(torch.tensor(trainer.update(buf)["pi_loss"]))
    original = load_export(cfg.teacher_dir)
    for a, b in zip(original.parameters(), trainer.teacher.parameters()):
        assert not b.requires_grad
        assert torch.equal(a, b)
