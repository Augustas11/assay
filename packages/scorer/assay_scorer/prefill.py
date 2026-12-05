from __future__ import annotations

import math
from statistics import median
from typing import Any, Literal

import httpx

BackendKind = Literal["replay", "pytorch", "openai_vllm"]
MAX_PREFILL_TOKENS_PER_PROBE = 64


def _round4_parity(val: float) -> float:
    if val == 0.0:
        return 0.0
    scaled = math.floor(abs(val) * 10000.0 + 0.5) / 10000.0
    signed = -scaled if val < 0.0 else scaled
    return 0.0 if signed == 0.0 else signed


def parse_completion_echo_logprobs(
    lp_block: dict[str, Any] | None,
    prompt_prefix_length: int,
    max_tokens: int = MAX_PREFILL_TOKENS_PER_PROBE,
) -> list[dict[str, Any]]:
    """Parse OpenAI/vLLM completion echo logprobs with exact @assay/core TS parity."""
    if not isinstance(lp_block, dict):
        return []
    tokens = lp_block.get("tokens")
    if not isinstance(tokens, list) or len(tokens) == 0:
        return []
    token_logprobs = lp_block.get("token_logprobs")
    if not isinstance(token_logprobs, list):
        token_logprobs = []
    top_logprobs = lp_block.get("top_logprobs")
    if not isinstance(top_logprobs, list):
        top_logprobs = []
    offsets = lp_block.get("text_offset")
    if not isinstance(offsets, list) or len(offsets) < len(tokens):
        return []

    traces: list[dict[str, Any]] = []
    for idx in range(len(tokens)):
        if len(traces) >= max_tokens:
            break
        off_raw = offsets[idx]
        if (
            isinstance(off_raw, bool)
            or not isinstance(off_raw, (int, float))
            or not math.isfinite(float(off_raw))
            or float(off_raw) < prompt_prefix_length
        ):
            continue
        chosen_raw = token_logprobs[idx] if idx < len(token_logprobs) else None
        if (
            chosen_raw is None
            or isinstance(chosen_raw, bool)
            or not isinstance(chosen_raw, (int, float))
            or not math.isfinite(float(chosen_raw))
        ):
            continue
        chosen_lp = float(chosen_raw)
        tok_raw = tokens[idx]
        tok_str = tok_raw if isinstance(tok_raw, str) else ("" if tok_raw is None else str(tok_raw))

        top_raw = top_logprobs[idx] if idx < len(top_logprobs) else None
        sorted_top: list[tuple[str, float]] = []
        if isinstance(top_raw, dict):
            sorted_top = sorted(
                (
                    (k if isinstance(k, str) else str(k), float(v))
                    for k, v in top_raw.items()
                    if not isinstance(v, bool)
                    and isinstance(v, (int, float))
                    and math.isfinite(float(v))
                ),
                key=lambda kv: (-kv[1], kv[0]),
            )

        if sorted_top:
            top1_tok, top1_lp = sorted_top[0]
            top1_match = tok_str == top1_tok
            if top1_match and len(sorted_top) > 1:
                margin = chosen_lp - sorted_top[1][1]
            elif not top1_match:
                margin = chosen_lp - top1_lp
            else:
                margin = 0.0
        else:
            top1_tok = tok_str
            top1_lp = chosen_lp
            top1_match = chosen_lp > -0.25
            margin = 0.0

        traces.append(
            {
                "position": len(traces),
                "token": tok_str,
                "chosenLogprob": _round4_parity(chosen_lp),
                "top1Token": top1_tok,
                "top1Logprob": _round4_parity(top1_lp),
                "top1Match": bool(top1_match),
                "margin": _round4_parity(margin),
            }
        )
    return traces


def _round6(val: float) -> float:
    return round(val * 1_000_000) / 1_000_000


def score_evidence_bundle(bundle: dict[str, Any]) -> dict[str, Any]:
    """Compute Assay statistical metrics & verdict with exact @assay/core TS parity."""
    samples = bundle.get("samples", [])
    calibration = bundle.get("calibration", {})

    by_class: dict[str, dict[str, Any]] = {}
    total_tokens = 0
    total_top1 = 0
    total_logprob = 0.0
    all_margins: list[float] = []
    cap_passed_count = 0

    for s_class in ("greedy", "sampled"):
        group = [s for s in samples if s.get("samplingClass") == s_class]
        if not group:
            continue

        class_tokens = 0
        class_top1 = 0
        class_logprob = 0.0
        class_margins: list[float] = []
        class_cap_pass = 0

        for sample in group:
            if sample.get("capabilityProbePassed"):
                class_cap_pass += 1
            for tok in sample.get("tokens", []):
                class_tokens += 1
                if tok.get("top1Match"):
                    class_top1 += 1
                class_logprob += float(tok.get("chosenLogprob", 0.0))
                class_margins.append(float(tok.get("margin", 0.0)))

        by_class[s_class] = {
            "sampleCount": len(group),
            "tokenCount": class_tokens,
            "top1Rate": _round6(class_top1 / class_tokens) if class_tokens else 0.0,
            "meanLogprob": _round6(class_logprob / class_tokens) if class_tokens else 0.0,
            "medianMargin": _round6(float(median(class_margins))) if class_margins else 0.0,
            "capabilityPassRate": _round6(class_cap_pass / len(group)),
        }

        total_tokens += class_tokens
        total_top1 += class_top1
        total_logprob += class_logprob
        all_margins.extend(class_margins)
        cap_passed_count += class_cap_pass

    overall_top1 = _round6(total_top1 / total_tokens) if total_tokens else 0.0
    overall_mean_lp = _round6(total_logprob / total_tokens) if total_tokens else 0.0
    overall_margin = _round6(float(median(all_margins))) if all_margins else 0.0
    capability_probe_passed = len(samples) > 0 and cap_passed_count == len(samples)

    insufficient = False
    quant_drift = False
    model_swap = False

    for s_class, metrics in by_class.items():
        band = calibration.get(s_class)
        if not band:
            continue
        if metrics["tokenCount"] < int(band["minTokens"]):
            insufficient = True
            continue
        if metrics["meanLogprob"] < float(band["quantDriftMeanLogprobMin"]):
            model_swap = True
        elif (
            metrics["top1Rate"] < float(band["top1RateMin"])
            or metrics["meanLogprob"] < float(band["meanLogprobMin"])
        ):
            quant_drift = True

    if len(samples) > 0 and not capability_probe_passed:
        verdict = "MODEL_SWAP"
    elif total_tokens == 0:
        verdict = "INSUFFICIENT_SAMPLES"
    elif model_swap:
        verdict = "MODEL_SWAP"
    elif quant_drift:
        verdict = "QUANT_DRIFT"
    elif insufficient:
        verdict = "INSUFFICIENT_SAMPLES"
    else:
        verdict = "CONSISTENT"

    return {
        "providerEns": bundle.get("providerEns"),
        "claimedModelId": bundle.get("claimedModelId"),
        "verdict": verdict,
        "capabilityProbePassed": capability_probe_passed,
        "overallTop1Rate": overall_top1,
        "overallMeanLogprob": overall_mean_lp,
        "overallMedianMargin": overall_margin,
        "byClass": by_class,
    }


class PrefillScorer:
    """Portable 3-tier teacher-forced prefill scorer (replay | pytorch | openai_vllm)."""

    def __init__(
        self,
        backend: BackendKind = "replay",
        model_id: str = "Qwen/Qwen2.5-1.5B-Instruct",
        vllm_url: str | None = None,
        device: str = "auto",
    ) -> None:
        self.backend = backend
        self.model_id = model_id
        self.vllm_url = vllm_url
        self.device = device
        self._model = None
        self._tokenizer = None

    def _load_pytorch(self) -> None:
        if self._model is not None:
            return
        try:
            import torch  # type: ignore
            from transformers import AutoModelForCausalLM, AutoTokenizer  # type: ignore
        except ImportError as exc:
            raise RuntimeError(
                "PyTorch backend requires `uv sync --extra ml` (torch + transformers)."
            ) from exc

        target = self.device
        if target == "auto":
            if torch.cuda.is_available():
                target = "cuda"
            elif hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
                target = "mps"
            else:
                target = "cpu"

        self._tokenizer = AutoTokenizer.from_pretrained(self.model_id)
        self._model = AutoModelForCausalLM.from_pretrained(self.model_id).to(target)
        self._model.eval()
        self.device = target

    def score_pair_pytorch(self, prompt: str, response: str) -> list[dict[str, Any]]:
        """Run a single teacher-forced prefill pass over prompt + response tokens."""
        import torch  # type: ignore
        import torch.nn.functional as F  # type: ignore

        self._load_pytorch()
        assert self._tokenizer is not None and self._model is not None

        prompt_ids = self._tokenizer.encode(prompt, add_special_tokens=True)
        full_ids = self._tokenizer.encode(prompt + response, add_special_tokens=True)
        if len(full_ids) <= len(prompt_ids):
            return []

        input_tensor = torch.tensor([full_ids], device=self.device)
        with torch.no_grad():
            logits = self._model(input_tensor).logits[0]

        log_probs = F.log_softmax(logits.float(), dim=-1)
        traces: list[dict[str, Any]] = []
        for idx in range(len(prompt_ids), len(full_ids)):
            token_id = full_ids[idx]
            row = log_probs[idx - 1]
            chosen_lp = float(row[token_id].item())
            top2_vals, top2_ids = torch.topk(row, k=2)
            top1_id = int(top2_ids[0].item())
            top1_lp = float(top2_vals[0].item())
            second_lp = float(top2_vals[1].item())
            top1_match = top1_id == token_id
            margin = (top1_lp - second_lp) if top1_match else (chosen_lp - top1_lp)

            traces.append(
                {
                    "position": idx - len(prompt_ids),
                    "token": self._tokenizer.decode([token_id]),
                    "chosenLogprob": round(chosen_lp, 4),
                    "top1Token": self._tokenizer.decode([top1_id]),
                    "top1Logprob": round(top1_lp, 4),
                    "top1Match": top1_match,
                    "margin": round(margin, 4),
                }
            )
        return traces

    def score_pair_openai_vllm(
        self,
        prompt: str,
        response: str,
        client: httpx.Client | None = None,
    ) -> list[dict[str, Any]]:
        """Query an OpenAI/vLLM /v1/completions reference server with echo=True, logprobs=5."""
        if not self.vllm_url:
            raise ValueError("vllm_url must be provided for openai_vllm backend")

        prompt_prefix = f"User: {prompt}\nAssistant: "
        payload = {
            "model": self.model_id,
            "prompt": f"{prompt_prefix}{response}",
            "max_tokens": 0,
            "echo": True,
            "logprobs": 5,
            "temperature": 0,
        }
        own_client = client is None
        http = client or httpx.Client(timeout=30.0)
        try:
            resp = http.post(self.vllm_url, json=payload)
            resp.raise_for_status()
            data = resp.json()
        finally:
            if own_client:
                http.close()

        choice = data["choices"][0]
        lp_block = choice["logprobs"]
        return parse_completion_echo_logprobs(lp_block, len(prompt_prefix))

    def score_bundle(self, bundle: dict[str, Any]) -> dict[str, Any]:
        if self.backend == "replay":
            return score_evidence_bundle(bundle)

        enriched_samples = []
        for sample in bundle.get("samples", []):
            if self.backend == "pytorch":
                tokens = self.score_pair_pytorch(sample["prompt"], sample["response"])
            elif self.backend == "openai_vllm":
                tokens = self.score_pair_openai_vllm(sample["prompt"], sample["response"])
            else:
                raise ValueError(f"Unsupported backend: {self.backend}")
            enriched = dict(sample)
            enriched["tokens"] = tokens
            enriched_samples.append(enriched)

        enriched_bundle = dict(bundle)
        enriched_bundle["samples"] = enriched_samples
        return score_evidence_bundle(enriched_bundle)
