
(function () {
    const badges = [
        ...document.querySelectorAll(".classificacao-badge"),
    ];

    if (!badges.length) return;

    const classes = [
        "CAMPEAO",
        "POTENCIAL",
        "ALERTA",
        "PREJUIZO",
    ];

    const cores = {
        CAMPEAO: "success",
        POTENCIAL: "info",
        ALERTA: "warning",
        PREJUIZO: "danger",
    };

    function atualizarBadge(badge, classificacao) {
        badge.className = "classificacao-badge badge";

        if (!classificacao) {
            badge.classList.add("text-bg-secondary");
            badge.textContent = "Indefinido";
            return;
        }

        const classe = classificacao.classe;
        const confianca =
            classificacao.probabilidades?.[classe] ?? 0;

        const incerto = confianca < 0.45;

        badge.classList.add(
            incerto ? "text-bg-secondary" : `text-bg-${cores[classe] || "secondary"}`
        );

        badge.textContent = incerto
            ? "Indefinido"
            : `${classe} (${Math.round(confianca * 100)}%)`;

        const detalhes = classes
            .map((c) => {
                const p = classificacao.probabilidades?.[c] ?? 0;

                return `${c}: ${Math.round(p * 100)}%`;
            })
            .join(" · ");

        badge.title = `${detalhes} | Modelo ${classificacao.versao}`;
    }

    async function enviarFeedback(id, payload) {
        const response = await fetch(
            `/anuncios/${encodeURIComponent(id)}/classificacao/feedback`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                },
                credentials: "same-origin",
                body: JSON.stringify(payload),
            }
        );

        if (!response.ok) {
            throw new Error("Falha ao enviar feedback.");
        }

        return response.json();
    }

    function criarFeedback(container, id, classificacao) {
        const wrapper = document.createElement("div");
        wrapper.className = "small mt-1";
        const status = document.createElement("span");
        status.setAttribute("role", "status");

        async function enviar(payload) {
            const buttons = [...wrapper.querySelectorAll("button")];
            buttons.forEach((button) => { button.disabled = true; });
            status.textContent = "";

            try {
                await enviarFeedback(id, classificacao
                    ? { ...payload, predicaoId: classificacao.predicaoId }
                    : { ...payload, manual: true });

                wrapper.textContent = "Obrigado pelo feedback!";
            } catch {
                buttons.forEach((button) => { button.disabled = false; });
                status.textContent = "Erro ao enviar feedback. Atualize a página ou tente novamente.";
            }
        }

        function botao(texto, acao) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "btn btn-link btn-sm p-0 me-2";
            button.textContent = texto;
            button.addEventListener("click", acao);
            return button;
        }

        function escolherClasse() {
            const opcoes = classes
                .filter((classe) => classe !== classificacao?.classe)
                .map((classe) => botao(classe, () =>
                    enviar({ concorda: false, classeCorreta: classe })
                ));
            wrapper.replaceChildren("Qual é a classe correta? ", ...opcoes, status);
        }

        if (classificacao) {
            wrapper.append(
                "A classificação está correta? ",
                botao("Sim", () => enviar({ concorda: true })),
                botao("Não", escolherClasse),
                status
            );
        } else {
            escolherClasse();
        }
        container.appendChild(wrapper);
    }

    async function carregarClassificacoes() {
        const ids = [
            ...new Set(badges.map((b) => Number(b.dataset.id))),
        ].filter((id) => Number.isInteger(id) && id > 0);

        if (!ids.length) return;

        badges.forEach((badge) => {
            badge.textContent = "Classificando...";
        });

        try {
            const response = await fetch(
                "/anuncios/classificacao-lote",
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    credentials: "same-origin",
                    body: JSON.stringify({ ids }),
                }
            );

            const resultados = await response.json();
            const manual = response.status === 503 && resultados.code === "MODELO_INDISPONIVEL";
            if (!response.ok && !manual) {
                throw new Error("Falha na classificação.");
            }

            badges.forEach((badge) => {
                const id = Number(badge.dataset.id);
                const classificacao = resultados[id];

                atualizarBadge(badge, classificacao);

                if (manual) badge.textContent = "Aguardando classificação";
                if (!classificacao && !manual) return;
                const container = document.createElement("div");

                criarFeedback(container, id, classificacao);

                badge.after(container);
            });
        } catch (error) {
            console.error("[CLASSIFICADOR]", error);

            badges.forEach((badge) => {
                badge.className =
                    "classificacao-badge badge text-bg-secondary";

                badge.textContent = "Indisponível";
                badge.title = "Não foi possível carregar a classificação.";
            });
        }
    }

    carregarClassificacoes();
})();
