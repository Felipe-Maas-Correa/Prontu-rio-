# ASSISTENTE DE IA PARA TRIAGEM CLINICA: ALINHAMENTO DO PROJETO INTEGRADOR AOS OBJETIVOS DE DESENVOLVIMENTO SUSTENTAVEL

Nome Sobrenome, Nome Sobrenome, Nome Sobrenome, Nome Sobrenome

1 Trabalho desenvolvido no Componente Curricular Disciplinar de Projeto Integrador.  
2 Estudante do curso de [nome do curso].  
3 Estudante do curso de [nome do curso].  
4 Estudante do curso de [nome do curso].  
5 Professor(a) orientador(a): [nome do(a) professor(a)].

**Introducao/Objetivos:**

O presente trabalho apresenta o desenvolvimento de um assistente de inteligencia artificial voltado ao apoio da triagem clinica, com foco na organizacao inicial de sintomas, identificacao de sinais de alerta e sugestao de prioridade conforme o Protocolo de Manchester. A proposta se relaciona aos Objetivos de Desenvolvimento Sustentavel, especialmente ao ODS 3 - Saude e Bem-Estar, por contribuir com a melhoria do atendimento em saude, e ao ODS 9 - Industria, Inovacao e Infraestrutura, por aplicar tecnologias digitais, modelos de linguagem e recuperacao de informacoes em um problema pratico. O objetivo do projeto foi construir uma solucao capaz de receber relatos clinicos, recuperar casos semelhantes em uma base vetorial e gerar respostas estruturadas para auxiliar a equipe de atendimento, sem substituir a avaliacao profissional.

**Metodologia:**

A metodologia adotada combinou pesquisa aplicada, desenvolvimento de software e experimentacao com inteligencia artificial generativa. O projeto foi organizado em tres camadas principais: interface web para interacao com o usuario, backend local em Python e base de dados clinicos. A base textual foi preparada a partir de arquivos CSV de treinamento e validacao, traduzidos e convertidos em casos clinicos em portugues. Em seguida, os casos foram indexados no ChromaDB por meio de embeddings gerados pelo modelo `pucpr/biobertpt-clin`, adequado ao dominio clinico em lingua portuguesa. O backend recebe os sintomas informados, gera embeddings da consulta, recupera os casos mais semelhantes, aplica uma etapa de reordenacao por termos criticos e monta um prompt contendo conversa atual, contexto recuperado, regras de seguranca e referencia do Protocolo de Manchester. A resposta e produzida localmente pelo modelo Mistral executado no Ollama e exibida na interface.

**Resultados e Discussao:**

Como resultado, foi desenvolvido um prototipo funcional de assistente para apoio a triagem, capaz de integrar interface, banco vetorial, modelo de embeddings clinicos e modelo generativo local. O sistema permite que o usuario descreva sintomas, receba perguntas objetivas para completar a triagem e gere um prontuario estruturado em formato JSON, contendo queixa principal, historico da doenca atual, sinais vitais quando informados, hipoteses, exames sugeridos, conduta inicial e classificacao de urgencia. A principal contribuicao do projeto esta na combinacao entre recuperacao de casos similares e regras explicitas de seguranca, reduzindo o risco de respostas genericas ou inventadas. A devolutiva social do projeto ocorre pela proposta de apoiar fluxos de atendimento em saude, favorecendo maior organizacao das informacoes clinicas e auxiliando profissionais na identificacao inicial de prioridade. Ainda assim, o sistema deve ser compreendido como ferramenta educacional e de apoio, pois a decisao clinica final depende de profissionais habilitados e da avaliacao presencial do paciente.

**Conclusao:**

Conclui-se que o projeto apresenta alinhamento consistente com os ODS ao aplicar inteligencia artificial para uma demanda social relevante: a melhoria do processo de triagem e organizacao de informacoes em saude. A arquitetura desenvolvida demonstra potencial para apoiar equipes de atendimento, especialmente ao destacar sinais de gravidade, sugerir prioridades e estruturar dados clinicos. Como trabalhos futuros, recomenda-se ampliar a base de casos em portugues, validar o desempenho com profissionais da area da saude, revisar continuamente as regras de seguranca e implementar mecanismos de auditoria das respostas geradas. Dessa forma, o projeto contribui para o uso responsavel da tecnologia no contexto clinico, mantendo a IA como apoio e nao como substituta da avaliacao humana.

**Palavras-chave:** Inteligencia artificial. Triagem clinica. Protocolo de Manchester. Saude digital. ODS.
