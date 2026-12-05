import httpx

from assay_scorer.prefill import (
    PrefillScorer,
    parse_completion_echo_logprobs,
    score_evidence_bundle,
)

CALIBRATION = {
    "greedy": {
        "top1RateMin": 0.88,
        "meanLogprobMin": -0.25,
        "quantDriftMeanLogprobMin": -1.15,
        "minTokens": 16,
    },
    "sampled": {
        "top1RateMin": 0.62,
        "meanLogprobMin": -0.78,
        "quantDriftMeanLogprobMin": -1.55,
        "minTokens": 16,
    },
}


def _make_bundle(mode: str):
    tokens_g = []
    tokens_s = []
    for i in range(20):
        if mode == "honest":
            tokens_g.append(
                {
                    "position": i,
                    "token": f"t{i}",
                    "chosenLogprob": -0.08,
                    "top1Token": f"t{i}",
                    "top1Logprob": -0.08,
                    "top1Match": True,
                    "margin": 1.4,
                }
            )
            tokens_s.append(
                {
                    "position": i,
                    "token": f"s{i}",
                    "chosenLogprob": -0.45,
                    "top1Token": f"s{i}",
                    "top1Logprob": -0.45,
                    "top1Match": i % 4 != 3,
                    "margin": 0.5,
                }
            )
        elif mode == "q4":
            tokens_g.append(
                {
                    "position": i,
                    "token": f"t{i}",
                    "chosenLogprob": -0.68,
                    "top1Token": "alt",
                    "top1Logprob": -0.15,
                    "top1Match": i % 2 == 0,
                    "margin": -0.53,
                }
            )
            tokens_s.append(
                {
                    "position": i,
                    "token": f"s{i}",
                    "chosenLogprob": -1.02,
                    "top1Token": "alt",
                    "top1Logprob": -0.2,
                    "top1Match": i % 3 == 0,
                    "margin": -0.82,
                }
            )
        else:
            tokens_g.append(
                {
                    "position": i,
                    "token": f"t{i}",
                    "chosenLogprob": -1.85,
                    "top1Token": "ref",
                    "top1Logprob": -0.12,
                    "top1Match": False,
                    "margin": -1.73,
                }
            )
            tokens_s.append(
                {
                    "position": i,
                    "token": f"s{i}",
                    "chosenLogprob": -1.95,
                    "top1Token": "ref",
                    "top1Logprob": -0.15,
                    "top1Match": False,
                    "margin": -1.80,
                }
            )

    return {
        "providerEns": f"{mode}.providers.assay.eth",
        "claimedModelId": "Qwen/Qwen2.5-1.5B-Instruct",
        "calibration": CALIBRATION,
        "samples": [
            {
                "samplingClass": "greedy",
                "prompt": "Explain Merkle proofs.",
                "response": "Hashes siblings to root.",
                "capabilityProbePassed": mode != "swap",
                "tokens": tokens_g,
            },
            {
                "samplingClass": "sampled",
                "prompt": "Explain CEI.",
                "response": "Checks effects interactions.",
                "capabilityProbePassed": mode != "swap",
                "tokens": tokens_s,
            },
        ],
    }


def test_replay_verdicts():
    honest = score_evidence_bundle(_make_bundle("honest"))
    q4 = score_evidence_bundle(_make_bundle("q4"))
    swap = score_evidence_bundle(_make_bundle("swap"))

    assert honest["verdict"] == "CONSISTENT"
    assert q4["capabilityProbePassed"] is True
    assert q4["verdict"] == "QUANT_DRIFT"
    assert swap["verdict"] == "MODEL_SWAP"


def test_failed_capability_forces_model_swap():
    honest_with_failed_cap = _make_bundle("honest")
    honest_with_failed_cap["samples"][0]["capabilityProbePassed"] = False
    res = score_evidence_bundle(honest_with_failed_cap)
    assert res["capabilityProbePassed"] is False
    assert res["verdict"] == "MODEL_SWAP"


def test_openai_vllm_backend_parsing():
    import json

    captured = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["payload"] = json.loads(request.content.decode("utf-8"))
        prefix = "User: Hi!\nAssistant: "
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "logprobs": {
                            "tokens": ["User: Hi!", "\nAssistant: ", "safe", " ok"],
                            "text_offset": [0, 9, len(prefix), len(prefix) + 4],
                            "token_logprobs": [-0.1, -0.05, -0.12, -0.08],
                            "top_logprobs": [
                                {"User: Hi!": -0.1, "Hello": -1.2},
                                {"\nAssistant: ": -0.05, ".": -2.0},
                                {"safe": -0.12, " bad": -1.4},
                                {" ok": -0.08, " no": -1.6},
                            ],
                        }
                    }
                ]
            },
        )

    transport = httpx.MockTransport(handler)
    scorer = PrefillScorer(backend="openai_vllm", vllm_url="http://mock-vllm/v1/completions")
    with httpx.Client(transport=transport) as client:
        traces = scorer.score_pair_openai_vllm("Hi!", "safe ok", client=client)

    assert captured["payload"]["max_tokens"] == 0
    assert captured["payload"]["prompt"] == "User: Hi!\nAssistant: safe ok"
    assert len(traces) == 2
    assert traces[0]["token"] == "safe"
    assert traces[0]["top1Match"] is True
    assert traces[1]["chosenLogprob"] == -0.08


def test_prefill_ts_python_parity_fixture():
    import json
    from pathlib import Path

    fixture_path = (
        Path(__file__).resolve().parents[2]
        / "core"
        / "test"
        / "fixtures"
        / "prefill-parity.json"
    )
    fixture = json.loads(fixture_path.read_text(encoding="utf-8"))
    lp_block = fixture["payload"]["choices"][0]["logprobs"]
    traces = parse_completion_echo_logprobs(lp_block, fixture["promptPrefixLength"])

    assert len(traces) == 64
    assert [t["position"] for t in traces] == list(range(64))
    assert sum(1 for t in traces if t["top1Match"]) == 61
    assert traces[4]["token"] == "w5" and traces[4]["top1Match"] is True and traces[4]["margin"] == 0.0
    assert traces[5]["token"] == "w6" and traces[5]["top1Match"] is False and traces[5]["margin"] == 0.0
    assert traces[7]["token"] == "w8" and traces[7]["top1Match"] is True and traces[7]["margin"] == 0.0
    assert (
        traces[9]["token"] == "w10"
        and traces[9]["top1Token"] == "alt"
        and traces[9]["top1Match"] is False
        and traces[9]["margin"] == 0.0
    )
    assert (
        traces[10]["token"] == "w11"
        and traces[10]["top1Token"] == "w11"
        and traces[10]["top1Match"] is True
        and traces[10]["margin"] == 0.0
    )
    assert (
        traces[11]["token"] == "5"
        and traces[11]["top1Token"] == "5"
        and traces[11]["top1Match"] is True
        and traces[11]["margin"] == 0.0
    )
    assert (
        traces[12]["token"] == "a"
        and traces[12]["top1Token"] == "5"
        and traces[12]["top1Match"] is False
        and traces[12]["margin"] == 0.0
    )
    assert (
        traces[13]["token"] == "w14"
        and traces[13]["chosenLogprob"] == -0.1235
        and traces[13]["top1Logprob"] == -0.1235
        and traces[13]["top1Match"] is True
        and traces[13]["margin"] == 0.8
    )
    assert (
        traces[18]["token"] == "w20"
        and traces[18]["top1Token"] == "w20"
        and traces[18]["top1Match"] is True
        and traces[18]["margin"] == 0.0
    )

    # Malformed / missing offsets return empty safely instead of crashing
    assert parse_completion_echo_logprobs({"tokens": ["a"], "token_logprobs": [-0.1]}, 0) == []

    # Unicode code-point tie-break matches TS & handles >308-digit OverflowError ints safely
    unicode_traces = parse_completion_echo_logprobs(
        {
            "tokens": ["😀", "ｘ"],
            "text_offset": [0, 2],
            "token_logprobs": [-0.5, -0.5],
            "top_logprobs": [
                {"😀": -0.5, "ｘ": -0.5},
                {"😀": -0.5, "ｘ": -0.5},
            ],
        },
        0,
    )
    assert len(unicode_traces) == 2
    assert unicode_traces[0]["top1Token"] == "ｘ" and unicode_traces[0]["top1Match"] is False
    assert unicode_traces[1]["top1Token"] == "ｘ" and unicode_traces[1]["top1Match"] is True

    huge = 10**400
    assert (
        parse_completion_echo_logprobs(
            {
                "tokens": ["ok"],
                "text_offset": [huge],
                "token_logprobs": [huge],
                "top_logprobs": [{"ok": huge}],
            },
            0,
        )
        == []
    )
